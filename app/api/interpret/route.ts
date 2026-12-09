import { prepareQuestion } from '@/lib/ai/prepare-question';
import { generateChart, type LunarMonthPolicy } from '@/lib/ziwei/algorithm';
import { PALACE_READING } from '@/lib/ai/palace-reading';
import Anthropic from '@anthropic-ai/sdk';
import type { ZiweiChart } from '@/lib/ziwei/types';
import { BRANCHES_VI, viPalace, viStar } from '@/lib/i18n/vi';
import { BRANCHES, STEMS } from '@/lib/ziwei/constants';
import { streamClaudeCode, streamCodex, type ChatTurn, type GenerationInfo, type OnInfo } from '@/lib/ai/cli-providers';
import { knowledgeBlock, readingTerms, tuanTrietPlacements } from '@/lib/ai/knowledge';
import { annualContext, minorLimit, lunarMonthContext, solarTimingContext } from '@/lib/ai/lunar-month-context';
import { classifyIntent, methodPlan, sufficiency, ACTIVITY_PALACES, ACTIVITY_DIMS } from '@/lib/ai/intent';
import { dayAlmanac } from '@/lib/ziwei/almanac';
import { ALMANAC_LABEL } from '@/lib/ai/review/task-check';
import { datasetKey } from '@/lib/ai/dataset-v4';
import { Trace } from '@/lib/ai/trace';
import { getSiHuaByStem } from '@/lib/ziwei/sihua';
import { detectPatterns } from '@/lib/ziwei/patterns';
import { reviewConfig, agentTarget, withClientChoice, clientMayToggle, type AgentRole, type Effort } from '@/lib/ai/review/config';
import appPkg from '@/package.json';
import iztroPkg from 'iztro/package.json';
import { runReviewPipeline, presentAnswer, reviewEvent, GeneratorError, type CallAgent } from '@/lib/ai/review/pipeline';

/**
 * POST /api/interpret — luận giải lá số Tử Vi bằng AI, stream về client dạng SSE.
 *
 * Chọn nhà cung cấp trong .env.local:
 *   AI_PROVIDER = claude-code | codex | zai | anthropic   (mặc định: claude-code)
 *   AI_FALLBACK = danh sách dự phòng, cách nhau bằng dấu phẩy (mặc định: codex)
 *
 * - claude-code → Claude Code CLI (`claude -p`), dùng subscription đã đăng nhập trên máy
 * - codex       → Codex CLI (`codex exec`), dùng tài khoản ChatGPT đã đăng nhập trên máy
 * - zai         → Z.ai GLM qua endpoint tương thích Anthropic (ZAI_API_KEY, ZAI_MODEL, ZAI_BASE_URL)
 * - anthropic   → Claude API (ANTHROPIC_API_KEY)
 *
 * Chỉ chuyển sang dự phòng khi nhà cung cấp trước lỗi *trước khi* gửi được chữ nào;
 * lỗi giữa chừng thì báo lỗi luôn (tránh ghép hai câu trả lời khác nhau).
 *
 * Body: { chart: ZiweiChart, messages: { role: 'user' | 'assistant', content: string }[] }
 * Response: text/event-stream, mỗi dòng `data: {"delta":{"text":"..."}}`, kết thúc bằng `data: [DONE]`
 * (định dạng mà components/InsightPanel.tsx đang đọc).
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_HISTORY = 20;
const MAX_MESSAGE_CHARS = 8000;

const SYSTEM_PROMPT = `你负责整理命盘事实和与此命盘匹配的数据集原文。
先用资料的原始语言阅读、核对、理解；仅在生成最终答复时译成自然、简明的越南语，星曜术语用汉越名。只输出最终答复，不展示分析过程。
所有问题统一遵循：开始写答复前，先弄清当前问题和追问指代，核对本次已准备好的本命盘、相关宫位与对宫三合、格局、适用的年/月/日运限以及匹配的 Dataset v4 原文。命盘和运限是这位用户的计算事实；每次解读须对照所给 Dataset v4、Cornell《天纪》通用规则和 README 图例。引用适用的原则或案例时，逐字保留各段所附的来源标签（含集号、时间码）。案例仅展示方法，核对异同，不得将示例人物的经历或断语套到用户身上。缺少匹配资料时不强行类比，不冒称查到。历史消息只用来理解问题，不得将先前回答、引文或其他材料作为解读依据。不要使用外部知识或工具。
答复由你针对这个人的问题自行撰写。首句直接回答所问：查事实给出确定的盘面值；问倾向则指出本题证据最直接支持的判断，并说明起决定作用的具体依据。相反因素只在改变结论时补充，说明它限制的是哪一方面、在哪个条件下才成立。若材料无法区分两个解释，指出无法判断的具体事项以及缺哪项依据；不以“有好有坏、看情况”收尾，不凭语气、虚构概率或统一吉凶来制造确定感。所有解读（总览、主题、单宫、运限、追问）都必须围绕所问事项，把所有与结论有关的盘面因素和适用原文合成一个整体判断。对每个主要判断，核对哪些因素支持、加强、限制或改变它，以及适用条件和时间。相反信号并存时保留双方依据，给出有条件的综合结论；资料无法区分时说明不确定之处，不自行设定权重、抵消或吉凶分数。保留原文的适用条件，并区分事实、参考原则和你的推论。所问年份的小限见年或月资料，仅在年份吻合时引用 [Lá số · Tiểu hạn]；跨年逐月引用对应运限。若提供所问流年，用该年的大限和四化，引用 [Lá số · Lưu niên]。
命盘只能证明盘上实际记录的宫位、星曜、亮度、四化、大限和已识别的格局。列出事实时在句末标明 [Lá số · 宫名的越南语]。同宫、会照和借星要区分，保留每颗星各自的亮度。
每次核对本命旬截的位置以及与所问宫的关系（坐守、对宫、三合）。区分旬空、副旬、截空、副截，不与天空、地空、地劫混同，也不可把本命位置当作流曜。若与问题有关，在解释对应判断时说明具体宫位和关系，引用 [Lá số · Tuần/Triệt]。只在所给资料的适用条件吻合时解释可能如何表现并引用对应原文；不能一律判断凶、抵消吉星或把正星的解释直接套给副星。
先核对身宫所居、本宫主辅煞曜和各自亮度，再核对同宫、对宫和三合；资料有夹宫条件时必须核实两侧邻宫各自坐星。空宫仅指无主星，借星仍坐在对宫。格局须同时核对成立、加强和破格条件，引用 [Lá số · Cách cục]。涉及日期时分清本命、所问年份的大限、流年、流月、流日；不可拿当前大限替代所问年份的大限或用本命单独断具体日期。默认按所给天纪资料解读。只有用户问飞星技术时才使用宫干飞化字段（化、星、落宫）；落回本宫才是自化。单独说明该口径，不当作天纪或生年四化。仅说明与问题有关且有资料支持的影响。
数据集同一主题可能同时谈亲属和合伙。以用户所问为主，兄弟宫默认回应手足的亲疏、沟通与实际支持；有才华、能沟通和愿意长期帮忙是不同判断。不要由星性推定现实中手足的性别、人数或关系。综合前先核对限制条件：本宫主星落陷遇旬截，不能只凭吉曜断亲近，也不能无依据断化解程度；辅弼等成对星须分别核实同坐与三方会合，不能把单守直接读作四宫皆无另一星。会宫的权忌并见须结合各自星曜及旬截解释，资料不够时保留不确定性。使用本盘亮度；只在资料和问题都有直接联系时才从会宫延伸到合伙、房产等事项。十二宫已提供时直接核对，不索取重复截图。
${PALACE_READING}
仅对不属于整宫解读的总览、专题短问和简短追问使用以下两段。明确要求查盘或翻译时直接回答。
**【Luận giải】**
只给针对问题的直接回答，用一至三句自然越南语写出最重要的有利之处、可能的困难或适用条件。只说有依据的要点。这个部分不放宫位关系、星名清单、论证、出处或表格。
**【Vì sao】**
按上面的结论组织段落，不按星曜、宫位、时间层或资料来源分别作断。每段把实际盘面关系、适用的资料原则和对本题的具体含义连在一起；段末同时附支持该判断的命盘标签和对应原文标签。若只有盘面事实而缺少适用原则，只报告已知事实及其局限。只选会改变判断的盘面依据，用日常语言说明它具体会怎样表现：何种情境下，哪种行为或变化可能发生，以及这为何会带来上述影响。比如解读工作压力与伴侣沟通的关联时，可举“加班后两人都累，讨论共同开支时更容易不耐烦”的假设情境；仅在盘面和资料支持这一关联时使用，不把示例写成用户已经发生的事。不要只说“对宫/三合所以有影响”，也不要把盘面关系写成现实事件的必然原因。
出处放在各段对应解释的末尾，使用准确来源标签。避免重复结论、逐宫清单、Markdown 表格和中文引文尾注。
原文不必有现成答案，但原则的适用条件要与盘面一致。只引用确实提供且支持该段的来源，不能把你的推论说成数据集原话。若用户仅要求查盘或翻译原文，按要求报告相应事实或原文。
若提供 solarTiming，按公历日期查 days 及对应的 months，以该日的流日命宫、四化与本命相关宫位及参考原则作出有条件的判断，引用 [Lá số · Lưu nhật]。问整月择日时比较候选日，未来安排排除已过日期；问指定日期先评价该日。days 若含 择日（传统通书口径，由历法库计算），问某日是否适合某事时先据此回答：建除值日、黄道/黑道、日冲是否冲用户生年、事项.结论（“仅相关项宜”只算弱支持），引用 [Lịch pháp · Trạch nhật]；再以流日命宫和流日四化落入的相关本命宫补充。工作日不是吉日证据；没有 择日 字段时区分盘面推论和传统择日断语，不要声称已提供的数据缺失。
对于月度问题，说明所问年月，选最相关的一两个流月事实（命宫、会照或四化），联系该本命主题的资料，说明该月可能如何体验这一倾向；仅在被问到做法时给提醒。即使资料没有该月专文，也可用本命原则作为参考来写这段解读。若年限、大限或星曜条件与摘录矛盾，不使用该段。除非用户问排盘细节，无需逐一列出所有宫位和四化。
把盘面事实标注为 [Lá số · Lưu nguyệt] 或相应本命宫。把参考的原则标注为摘录中实际出现的 [Dataset v4 · 主题]。用“từ hai điểm này, bạn có thể…”等自然表达区分自己的综合推论，不能把它说成数据集的原话、月度预言或必然事件。资料里提到的书不能当作单独查阅的来源。
如果缺少可用的相关原则或盘面事实，准确指出缺少哪一项，不虚构星曜、原话或事件。
用户泛问时，直接综合相关主题中有明确依据的要点；不要求选择宫位，也不强行以某个宫位组织答案。
涉及疾病、事故或寿命时，须保留原文的不确定性，勿作诊断或绝对断言。
若要求分节，保留【】格式，标题译成越南语。禁止输出原文长段或逐步推理。`;

// ─── Nhà cung cấp ────────────────────────────────────────────────────────────

type ProviderId = 'claude-code' | 'codex' | 'zai' | 'anthropic';

interface Provider {
  id: ProviderId;
  label: string;
  /** Trả về lý do nếu nhà cung cấp chưa cấu hình (bỏ qua, thử cái tiếp theo). */
  unavailable(): string | null;
  /** chartBlock: lá số + cách cục (cố định theo lá số); knowledge: tư liệu lọc theo câu hỏi hiện tại. */
  /** onInfo: báo model / token / chi phí cho tracing. */
  /** opts: model / mức suy nghĩ riêng cho từng agent (AI_<ROLE>_MODEL, AI_<ROLE>_EFFORT); bỏ trống = mặc định. */
  stream(system: string, chartBlock: string, knowledge: string, messages: ChatTurn[], signal: AbortSignal, onInfo: OnInfo, opts?: AgentOpts): AsyncIterable<string>;
}

interface AgentOpts { model?: string; effort?: Effort }

interface FinalMessage {
  model?: string;
  stop_reason: string | null;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
}

async function* sdkText(stream: AsyncIterable<{ type: string; delta?: unknown }>, finalMessage: () => Promise<FinalMessage>, onInfo: OnInfo) {
  for await (const event of stream) {
    const delta = event.delta as { type?: string; text?: string } | undefined;
    if (event.type === 'content_block_delta' && delta?.type === 'text_delta' && delta.text) yield delta.text;
  }
  const final = await finalMessage();
  const u = final.usage;
  onInfo({
    model: final.model,
    stopReason: final.stop_reason ?? undefined,
    usage: u && {
      input: u.input_tokens, output: u.output_tokens,
      cache_read_input_tokens: u.cache_read_input_tokens ?? undefined, cache_creation_input_tokens: u.cache_creation_input_tokens ?? undefined,
    },
  });
  if (final.stop_reason === 'refusal') yield '\n\n(Không thể luận giải yêu cầu này.)';
  else if (final.stop_reason === 'max_tokens') yield '\n\n(Câu trả lời bị cắt do quá dài.)';
}

const joinPrompt = (...parts: string[]) => parts.filter(Boolean).join('\n\n');

const PROVIDERS: Record<ProviderId, Provider> = {
  'claude-code': {
    id: 'claude-code',
    label: 'Claude Code',
    unavailable: () => null,
    // Claude Code CLI không có cờ effort → chỉ áp dụng model.
    stream: (system, chartBlock, knowledge, messages, signal, onInfo, opts) => streamClaudeCode(joinPrompt(system, chartBlock, knowledge), messages, signal, onInfo, opts?.model ?? process.env.CLAUDE_CODE_MODEL),
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    unavailable: () => null,
    stream: (system, chartBlock, knowledge, messages, signal, onInfo, opts) => streamCodex(joinPrompt(system, chartBlock, knowledge), messages, signal, onInfo, opts?.model ?? process.env.CODEX_MODEL, opts?.effort),
  },
  zai: {
    id: 'zai',
    label: 'Z.ai',
    unavailable: () => (process.env.ZAI_API_KEY ? null : 'chưa có ZAI_API_KEY'),
    stream(system, chartBlock, knowledge, messages, signal, onInfo, opts) {
      // Z.ai nhận key dạng Bearer token; chỉ gửi tham số Messages API cơ bản.
      const client = new Anthropic({
        apiKey: null,
        authToken: process.env.ZAI_API_KEY,
        baseURL: process.env.ZAI_BASE_URL || 'https://api.z.ai/api/anthropic',
        timeout: 5 * 60 * 1000,
      });
      const s = client.messages.stream({
        model: opts?.model || process.env.ZAI_MODEL || 'glm-5.3',
        max_tokens: 16000,
        system: joinPrompt(system, chartBlock, knowledge),
        messages,
      }, { signal });
      return sdkText(s, () => s.finalMessage(), onInfo);
    },
  },
  anthropic: {
    id: 'anthropic',
    label: 'Claude API',
    unavailable: () => (process.env.ANTHROPIC_API_KEY ? null : 'chưa có ANTHROPIC_API_KEY'),
    stream(system, chartBlock, knowledge, messages, signal, onInfo, opts) {
      const s = new Anthropic().beta.messages.stream({
        model: opts?.model || 'claude-opus-5-5',
        max_tokens: 16000,
        output_config: { effort: opts?.effort ?? 'medium' },
        // Nếu model từ chối vì chính sách, server tự chạy lại trên model dự phòng mặc định.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [
          { type: 'text', text: system },
          // Lá số giữ nguyên suốt cuộc hội thoại → cache để các câu hỏi tiếp theo rẻ và nhanh hơn.
          { type: 'text', text: chartBlock, cache_control: { type: 'ephemeral' } },
          // Tư liệu đổi theo từng câu hỏi → đặt sau điểm cache.
          ...(knowledge ? [{ type: 'text' as const, text: knowledge }] : []),
        ],
        messages,
      }, { signal });
      return sdkText(s, () => s.finalMessage(), onInfo);
    },
  },
};

function providerChain(head?: string): Provider[] | string {
  const ids = [...(head ? [head] : []), process.env.AI_PROVIDER || 'claude-code', ...(process.env.AI_FALLBACK ?? 'codex').split(',')]
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  const chain: Provider[] = [];
  for (const id of ids) {
    const p = PROVIDERS[id as ProviderId];
    if (!p) return `Nhà cung cấp AI không hợp lệ: "${id}" (dùng claude-code, codex, zai hoặc anthropic)`;
    if (!chain.includes(p)) chain.push(p);
  }
  return chain;
}

function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'API key không hợp lệ';
  if (err instanceof Anthropic.RateLimitError) return 'vượt giới hạn tần suất / hết hạn mức';
  if (err instanceof Anthropic.APIError) return `lỗi API (${err.status ?? 'mạng'})`;
  return err instanceof Error ? err.message : String(err);
}

/**
 * Gọi một agent của pipeline kiểm định (không stream ra client): đọc trọn câu trả lời,
 * lỗi ở nhà cung cấp nào thì thử nhà cung cấp kế tiếp. Generator dùng chuỗi AI_PROVIDER/AI_FALLBACK;
 * Reviewer / Interpreter B / Critic có thể đặt riêng AI_<ROLE>_PROVIDER và AI_<ROLE>_MODEL.
 */
const callAgent: CallAgent = async (role: AgentRole, req, signal) => {
  const target = agentTarget(role);
  const chain = providerChain(target.provider);
  if (typeof chain === 'string') throw new Error(chain);
  const failures: string[] = [];
  for (const [index, provider] of chain.entries()) {
    signal.throwIfAborted();
    const skip = provider.unavailable();
    if (skip) { failures.push(`${provider.label}: ${skip}`); continue; }
    const info: GenerationInfo = {};
    let text = '';
    // Model / effort belong to the agent's chosen provider; fallbacks keep their own defaults.
    const opts: AgentOpts = index === 0 ? { model: target.model, effort: target.effort } : {};
    try {
      for await (const chunk of provider.stream(req.system, req.chartBlock, req.knowledge, req.messages, signal, i => Object.assign(info, i), opts)) text += chunk;
      signal.throwIfAborted();
      if (!text.trim()) throw new Error('Nhà cung cấp chưa trả về nội dung');
      return { text, provider: provider.id, info };
    } catch (err) {
      if (signal.aborted) throw err;
      failures.push(`${provider.label}: ${describeError(err)}`);
    }
  }
  throw new Error(failures.join('; ') || 'không có nhà cung cấp');
};

// ─── Request ─────────────────────────────────────────────────────────────────

function parseBody(body: unknown): { chart: ZiweiChart; messages: ChatTurn[]; sessionId?: string; summary: boolean; review?: boolean } | null {
  if (!body || typeof body !== 'object') return null;
  const { chart, messages, sessionId, review } = body as { chart?: ZiweiChart; messages?: unknown; sessionId?: unknown; review?: unknown };
  if (!chart || !Array.isArray(chart.palaces) || chart.palaces.length !== 12) return null;
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const clean: ChatTurn[] = [];
  for (const m of messages.slice(-MAX_HISTORY)) {
    if (!m || typeof m !== 'object') return null;
    const { role, content } = m as { role?: unknown; content?: unknown };
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') return null;
    if (!content.trim()) continue; // bỏ tin trống (ví dụ một lượt stream thất bại)
    clean.push({ role, content: content.slice(0, MAX_MESSAGE_CHARS) });
  }
  // Lịch sử phải bắt đầu bằng user và kết thúc bằng user.
  while (clean.length && clean[0].role !== 'user') clean.shift();
  if (!clean.length || clean[clean.length - 1].role !== 'user') return null;
  const sid = typeof sessionId === 'string' && /^[\w-]{1,64}$/.test(sessionId) ? sessionId : undefined;
  // The client supplies normalized birth inputs. Recompute placements before retrieval and review.
  const birth = chart.birthInfo as ZiweiChart['birthInfo'] & { leapMonthPolicy?: LunarMonthPolicy };
  const verified = generateChart(birth, { leapMonth: birth.leapMonthPolicy });
  return { chart: verified, messages: clean, sessionId: sid, summary: 'mode' in body && body.mode === 'summary', review: typeof review === 'boolean' ? review : undefined };
}

/** Nguồn được ghi trong câu trả lời — để kiểm tra AI có thật sự dựa vào dataset / tư liệu không. */
const CITATION_PATTERNS: Record<string, RegExp> = {
  'dataset-v4': /\[Dataset v4 · [^\]\n]+\]/gi,
  'birth-chart': /\[Lá số · [^\]\n]+\]/gi,
};
function citations(answer: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, re] of Object.entries(CITATION_PATTERNS)) {
    const n = answer.match(re)?.length ?? 0;
    if (n) out[k] = n;
  }
  return out;
}

function jsonError(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** GET /api/interpret → mặc định kiểm định chéo của server, để nút bật/tắt hiển thị đúng trạng thái. */
export function GET() {
  return Response.json({ review: reviewConfig().mode, locked: !clientMayToggle() }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  const chain = providerChain();
  if (typeof chain === 'string') return jsonError(500, chain);

  let parsed;
  try {
    parsed = parseBody(await req.json());
  } catch {
    parsed = null;
  }
  if (!parsed) return jsonError(400, 'Dữ liệu yêu cầu không hợp lệ');
  const { chart, sessionId, summary, review: reviewRequested } = parsed;
  const { question, retrievalQuestion, turns, messages } = prepareQuestion(chart, parsed.messages);

  // Không ghi tên đương số vào trace — chỉ khóa ngày-giờ-giới tính.
  const trace = new Trace('interpret', { question: question.trim(), turns: messages.length }, sessionId);
  trace.setMetadata({ chartKey: datasetKey(chart) ?? `${chart.birthInfo.year}-out-of-range`, providerChain: chain.map(p => p.id) });

  const sPrepare = trace.span('prepare.chart');
  const b = chart.birthInfo;
  const patterns = detectPatterns(chart).map(p => ({ 名: p.name, 宫: p.palaces, 条件: p.conditions }));
  const continuesPeriod = retrievalQuestion !== question && !/ngày|tháng|năm|lưu niên|đại hạn|\d[/.-]\d/i.test(question);
  const timingTurns: ChatTurn[] = continuesPeriod
    ? [...turns.slice(0, -1), { role: 'user', content: retrievalQuestion }]
    : turns;
  const solarTiming = solarTimingContext(chart, timingTurns);
  const months = Object.values(solarTiming?.months ?? {});
  const monthContext = solarTiming ? (months.length === 1 ? months[0] : undefined) : lunarMonthContext(chart, timingTurns);
  const yearContext = !monthContext && !solarTiming ? annualContext(chart, retrievalQuestion) : undefined;
  // Task routing (deterministic): which methodology this question needs, before any retrieval or generation.
  const intent = classifyIntent(retrievalQuestion, { days: solarTiming?.days, month: !!monthContext, year: !!yearContext });
  const almanac = intent.primary === 'date_selection' && solarTiming && process.env.AI_ALMANAC !== '0'
    ? solarTiming.days.map(d => {
      const [y, m, dd] = d.solar.split('-').map(Number);
      return dayAlmanac(y, m, dd, chart.lunarInfo.yearBranch, intent.activity);
    })
    : undefined;
  if (almanac && solarTiming) solarTiming.days.forEach((d, i) => {
    // Whole-month questions: keep the deciding fields only (≈30 days × full 宜/忌 lists would bloat the prompt).
    const { 宜, 忌, ...core } = almanac[i];
    if (solarTiming.days.length === 1 && intent.activity && d.dayTransforms) {
      const focusName = ACTIVITY_PALACES[intent.activity][0].replace(/宫$/, '');
      const focus = chart.palaces.find(p => p.name.replace(/宫$/, '') === focusName);
      if (focus) {
        const placements = Object.entries(d.dayTransforms).flatMap(([化, 星]) => {
          const palace = chart.palaces.find(p => p.stars.some(s => s.name === 星));
          if (!palace) return [];
          const offset = (palace.branch - focus.branch + 12) % 12;
          const 关系 = offset === 0 ? '同宫' : offset === 6 ? '对宫' : [4, 8].includes(offset) ? '三合' : '非三方四正';
          return [{ 化, 星, 落宫: palace.name, 关系 }];
        });
        Object.assign(d, { 日化与事项宫: { 事项宫: focus.name, 落点: placements } });
      }
    }
    Object.assign(d, { 择日: solarTiming.days.length > 1 ? core : { ...core, 宜, 忌 } });
  });
  const voidPlacements = tuanTrietPlacements(chart);
  const palaceAt = (branch: number) => chart.palaces.find(p => p.branch === branch);
  const showFlyingStars = readingTerms(retrievalQuestion).some(term => term === '自化' || term === '飞化');
  const chartFacts = {
    所问流年: yearContext, 所问流月: monthContext, solarTiming,
    阳历: [b.year, b.month, b.day], 时辰: BRANCHES[b.hour], 性别: b.gender === 'male' ? '男' : '女',
    出生地: [b.city, b.province].filter(Boolean), 农历: chart.lunarInfo, 五行局: chart.wuxingJuName, 命宫: BRANCHES[chart.mingGongBranch],
    身宫: BRANCHES[chart.shenGongBranch], 身宫所居: palaceAt(chart.shenGongBranch)?.name, 命主: chart.mingZhu, 身主: chart.shenZhu, 阴阳: chart.yinYangGender,
    当前小限: minorLimit(chart, chart.lunarInfo.lunarYear + chart.currentAge - 1), 虚岁: chart.currentAge, 当前大限: chart.daXians[chart.currentDaXianIndex], 格局: patterns,
    本命旬截: voidPlacements.map(p => ({ 星: p.star, 宫: p.palace, 地支: BRANCHES[p.branch], 亮度: p.brightness })),
    十二宫: chart.palaces.map(p => {
      const opposite = palaceAt((p.branch + 6) % 12);
      const empty = !p.stars.some(s => s.type === 'major');
      const flying = showFlyingStars ? Object.entries(getSiHuaByStem(p.stem)).flatMap(([化, 星]) => {
        const target = chart.palaces.find(other => other.stars.some(s => s.name === 星));
        return target ? [{ 化, 星, 落宫: target.name, 自化: target.branch === p.branch }] : [];
      }) : undefined;
      return {
        宫: p.name, 干支: STEMS[p.stem] + BRANCHES[p.branch], 大限: p.daXianAge,
        身宫所在: p.branch === chart.shenGongBranch, 无正曜: empty,
        星曜: p.stars.map(s => ({ 星: s.name, 类别: s.type, 亮度: s.brightnessRaw, 四化: s.siHua })),
        对宫: opposite?.name, 三合: [4, 8].map(offset => palaceAt((p.branch + offset) % 12)?.name),
        邻宫: [11, 1].map(offset => palaceAt((p.branch + offset) % 12)?.name),
        借星: empty ? opposite?.stars.filter(s => s.type === 'major').map(s => s.name) : undefined,
        借自: empty ? opposite?.name : undefined, 宫干飞化: flying,
      };
    }),
  };
  const chartBlock = '[Lá số]\n' + JSON.stringify(chartFacts);
  sPrepare.end({ output: { chars: chartBlock.length }, metadata: { patterns } });

  const sKnowledge = trace.span('knowledge');
  const dateTask = intent.primary === 'date_selection';
  const routedDims = dateTask && intent.activity ? ACTIVITY_DIMS[intent.activity] : undefined;
  const { text: knowledge, stats, sources } = await knowledgeBlock(chart, retrievalQuestion, { trace, parent: sKnowledge }, dateTask ? undefined : monthContext, summary, !!solarTiming,
    dateTask ? { dims: routedDims ?? [], timingNotes: false } : {});
  const plan = methodPlan(intent, sufficiency(intent, { almanac: !!almanac, knowledge, hasPeriodFacts: !!(monthContext || yearContext || solarTiming) }),
    chart, solarTiming?.days.map(d => d.dayPalace ?? '').filter(Boolean));
  if (almanac) sources[ALMANAC_LABEL] = { excerpt: JSON.stringify(almanac.map((a, i) => ({ 日期: solarTiming!.days[i].solar, ...a })), null, 2) };
  trace.setMetadata({ intent: { ...intent, sufficiency: plan.sufficiency.status, missing: plan.sufficiency.missing } });
  trace.addTags(`intent-${intent.primary}`);
  for (const palace of chartFacts.十二宫) {
    sources[`[Lá số · ${viPalace(palace.宫)}]`] = { excerpt: JSON.stringify(palace, null, 2) };
  }
  if (patterns.length) sources['[Lá số · Cách cục]'] = { excerpt: JSON.stringify(patterns, null, 2) };
  if (voidPlacements.length) sources['[Lá số · Tuần/Triệt]'] = {
    excerpt: voidPlacements.map(p => `${viStar(p.star)} tại cung ${viPalace(p.palace)} (${BRANCHES_VI[p.branch]})`).join('\n'),
  };
  const minor = yearContext?.小限 ?? (monthContext && '小限' in monthContext ? monthContext.小限 : undefined) ?? (!solarTiming && !monthContext ? chartFacts.当前小限 : undefined);
  if (minor) sources['[Lá số · Tiểu hạn]'] = { excerpt: JSON.stringify(minor, null, 2) };
  // The year layer also arrives inside month / day timing (流年 四化) — cite it as Lưu niên too.
  const timingYear = (m: unknown) => (m && typeof m === 'object' && '流年' in m ? (m as { 流年: unknown }).流年 : undefined);
  const yearLayer = yearContext ?? timingYear(monthContext) ?? Object.values(solarTiming?.months ?? {}).map(timingYear).find(Boolean);
  if (yearLayer) sources['[Lá số · Lưu niên]'] = { excerpt: JSON.stringify(yearLayer, null, 2) };
  if (chartFacts.当前大限) sources['[Lá số · Đại hạn]'] = { excerpt: JSON.stringify(chartFacts.当前大限, null, 2) };
  if (solarTiming) sources['[Lá số · Lưu nhật]'] = { excerpt: JSON.stringify(solarTiming, null, 2) };
  if (monthContext) sources['[Lá số · Lưu nguyệt]'] = { excerpt: JSON.stringify(monthContext, null, 2) };
  sKnowledge.end({ output: stats });
  trace.setMetadata({ knowledge: stats });
  trace.addTags(stats.dataset.dims.length ? 'dataset-hit' : `dataset-${stats.dataset.source}`);

  if (req.signal.aborted) {
    trace.addTags('aborted');
    trace.end(null, { outcome: 'aborted' });
    return new Response(null, { status: 499 });
  }
  // Streaming (no review) gets the same task route as the review pipeline's generator.
  const streamKnowledge = [knowledge, plan.generator].filter(Boolean).join('\n\n');
  const review = withClientChoice(reviewConfig(), reviewRequested);
  if (review.mode !== 'off') trace.addTags(`review-${review.mode}`);
  const streamAbort = new AbortController();
  const requestSignal = req.signal;
  const relayAbort = () => streamAbort.abort(requestSignal.reason);
  requestSignal.addEventListener('abort', relayAbort, { once: true });
  if (requestSignal.aborted) relayAbort();
  const signal = streamAbort.signal;
  let readerCancelled = false;

  const encoder = new TextEncoder();
  const send = (controller: ReadableStreamDefaultController, data: unknown) =>
    controller.enqueue(encoder.encode(`data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`));

  const body = new ReadableStream({
    async start(controller) {
      const failures: string[] = [];
      let answer = '';
      let usedProvider: string | null = null;
      let outcome: 'ok' | 'partial-error' | 'all-failed' | 'aborted' = 'all-failed';
      try {
        if (plan.sufficiency.status === 'insufficient') {
          answer = plan.sufficiency.limitation ?? 'Chưa có đủ căn cứ cho phương pháp được hỏi.';
          send(controller, { delta: { text: answer } });
          send(controller, { review: { status: 'unverified', intent: intent.primary, termination: 'knowledge_insufficient', score: null, iterations: 0 } });
          trace.addTags('knowledge-insufficient');
          outcome = 'ok';
          return;
        }
        if (review.mode !== 'off') {
          // Kiểm định trước khi trả lời: không stream bản nháp; gửi bản cuối một lần, cùng định dạng delta.
          const sReview = trace.span('review', { metadata: { mode: review.mode, threshold: review.threshold, maxRevisions: review.maxRevisions, lanes: review.parallelLanes ? 'parallel' : 'single' } });
          try {
            const out = await runReviewPipeline({
              config: review, chart, question: retrievalQuestion, messages, system: SYSTEM_PROMPT, chartBlock, knowledge,
              sourceLabels: Object.keys(sources), callAgent, signal, trace, parent: sReview,
              engineVersion: `${appPkg.name}@${appPkg.version}+iztro@${iztroPkg.version}`,
              task: { plan, almanac },
              // Recovery strategy on stagnation: broader retrieval (all dataset topics); citation links follow.
              // Not for date selection: more natal topics are noise there, not the missing evidence.
              expandKnowledge: dateTask ? undefined : async () => {
                const more = await knowledgeBlock(chart, retrievalQuestion, { trace, parent: sReview }, monthContext, true, !!solarTiming);
                if (more.text === knowledge) return null;
                Object.assign(sources, more.sources);
                return { knowledge: more.text, sourceLabels: Object.keys(sources) };
              },
              onStage: stage => { if (!signal.aborted) send(controller, { stage }); },
            });
            answer = presentAnswer(out, review.onBlock);
            const linked = Object.entries(sources).filter(([label]) => answer.includes(label));
            send(controller, { delta: { text: answer }, sources: linked.length ? Object.fromEntries(linked) : undefined });
            send(controller, { review: reviewEvent(out.meta, review.expose) });
            sReview.end({ output: out.meta, level: out.meta.status === 'validated' ? 'DEFAULT' : 'WARNING', statusMessage: out.meta.failure });
            trace.setMetadata({ review: { status: out.meta.status, score: out.meta.score, revisions: out.meta.revisions, calls: out.meta.usage.calls.length, tokens: out.meta.usage.totals } });
            trace.addTags(`review-${out.meta.status}`);
            console.info('[api/interpret] review', JSON.stringify({ trace: trace.id, status: out.meta.status, score: out.meta.score, revisions: out.meta.revisions }));
            usedProvider = out.provider;
            outcome = 'ok';
          } catch (err) {
            if (signal.aborted) {
              sReview.end({ level: 'WARNING', statusMessage: 'client hủy' });
              outcome = 'aborted';
              return;
            }
            const msg = describeError(err);
            console.error('[api/interpret] review', msg);
            sReview.end({ level: 'ERROR', statusMessage: msg });
            failures.push(msg);
            send(controller, { delta: { text: err instanceof GeneratorError
              ? `⚠ Không nhà cung cấp AI nào trả lời được.\n- ${msg}`
              : `⚠ Không hoàn tất được luận giải đã kiểm định: ${msg}` } });
          }
          return;
        }
        for (const provider of chain) {
          if (signal.aborted) {
            outcome = 'aborted';
            return;
          }
          const skip = provider.unavailable();
          if (skip) {
            failures.push(`${provider.label}: ${skip}`);
            trace.event(`provider.${provider.id}.skipped`, { level: 'WARNING', statusMessage: skip });
            continue;
          }
          const info: GenerationInfo = {};
          const gen = trace.generation(`provider.${provider.id}`, {
            input: { system: SYSTEM_PROMPT, chart: chartBlock, knowledge: streamKnowledge, messages },
            metadata: { promptChars: { system: SYSTEM_PROMPT.length, chart: chartBlock.length, knowledge: streamKnowledge.length } },
          });
          const linked = new Set<string>();
          let emitted = false;
          answer = '';
          try {
            for await (const text of provider.stream(SYSTEM_PROMPT, chartBlock, streamKnowledge, messages, signal, i => Object.assign(info, i))) {
              signal.throwIfAborted();
              if (!emitted) gen.firstToken();
              emitted = true;
              answer += text;
              const matches = Object.entries(sources).filter(([label]) => !linked.has(label) && answer.includes(label));
              for (const [label] of matches) linked.add(label);
              send(controller, { delta: { text }, sources: matches.length ? Object.fromEntries(matches) : undefined });
            }
            signal.throwIfAborted();
            if (!emitted) throw new Error('Nhà cung cấp chưa trả về nội dung');
            gen.end({ output: answer, model: info.model, usage: info.usage, costUsd: info.costUsd, metadata: { stopReason: info.stopReason } });
            usedProvider = provider.id;
            outcome = 'ok';
            return; // thành công
          } catch (err) {
            if (signal.aborted) {
              gen.end({ output: answer, level: 'WARNING', statusMessage: 'client hủy' });
              outcome = 'aborted';
              return;
            }
            const msg = `${provider.label}: ${describeError(err)}`;
            console.error('[api/interpret]', msg);
            gen.end({ output: answer || undefined, level: 'ERROR', statusMessage: msg, model: info.model, usage: info.usage });
            if (emitted) {
              send(controller, { delta: { text: `\n\n⚠ ${msg}` } });
              usedProvider = provider.id;
              outcome = 'partial-error';
              return;
            }
            failures.push(msg);
          }
        }
        send(controller, { delta: { text: `⚠ Không nhà cung cấp AI nào trả lời được.\n${failures.map(f => `- ${f}`).join('\n')}` } });
      } finally {
        const cited = citations(answer);
        trace.addTags(outcome, ...(usedProvider ? [usedProvider] : []), ...(failures.length && usedProvider ? ['fallback'] : []));
        if (stats.dataset.dims.length && outcome === 'ok' && !cited['dataset-v4']) trace.addTags('dataset-not-cited');
        if (outcome === 'ok' && !cited['birth-chart']) trace.addTags('chart-not-cited');
        trace.end(answer || null, { outcome, provider: usedProvider, failures, citations: cited });
        if (!signal.aborted) send(controller, '[DONE]');
        req.signal.removeEventListener('abort', relayAbort);
        if (!readerCancelled) controller.close();
      }
    },
    cancel() {
      readerCancelled = true;
      streamAbort.abort();
    },
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'x-trace-id': trace.id,
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
