import type { ZiweiChart } from '@/lib/ziwei/types';
import type { ChatTurn } from './cli-providers';
import { readingQuestion } from './knowledge';

// Match whole phrases so a correction cannot change a date, a name inside a
// longer word, or the polarity of a question. Leave ambiguous wording intact.
const corrections: [RegExp, string][] = [
  [/(?<![\p{L}\p{N}])(?:luan|luanaj|luânj|luận)[ \t]+(?:giai|giair|gỉai|giải)(?!\p{L})/giu, 'luận giải'],
  [/(?<!\p{L})(?:ngan|ngắn)[ \t]+(?:gon|gonj)(?!\p{L})/giu, 'ngắn gọn'],
  [/(?<!\p{L})(?:am lich|âm lich)(?!\p{L})/giu, 'âm lịch'],
  [/(?<!\p{L})duong lich(?!\p{L})/giu, 'dương lịch'],
  [/(?<!\p{L})cung huynh de(?!\p{L})/giu, 'cung Huynh Đệ'],
  [/(?<!\p{L})cung phu the(?!\p{L})/giu, 'cung Phu Thê'],
  [/(?<!\p{L})cung quan loc(?!\p{L})/giu, 'cung Quan Lộc'],
  [/(?<!\p{L})onboard(?:ing)?(?!\p{L})/giu, 'nhận việc'],
  [/(?<!\p{L})(?:ko|khong|k)(?=[ \t]*[?？]|[ \t]*$)/giu, 'không'],
];

function normalizeQuestion(text: string): string {
  // Preserve quotations, links, code and existing source labels verbatim.
  return text.split(/(```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”]*”|\[[^\]\n]*\]|https?:\/\/[^\s]+)/gu)
    .map((part, index) => index % 2 ? part : corrections.reduce(
      (result, [pattern, replacement]) => result.replace(pattern, replacement), part.normalize('NFC'),
    )).join('').trim();
}

export function prepareQuestion(chart: ZiweiChart, history: ChatTurn[]) {
  const turns = history.map(turn => turn.role === 'user'
    ? { ...turn, content: normalizeQuestion(turn.content) }
    : turn);
  const latest = turns[turns.length - 1].content;
  const question = latest.replace(/Hãy trả lời hoàn toàn bằng tiếng Việt[^\n]*/g, '').trim() || latest;
  const previous = turns.slice(0, -1).reverse().filter(turn => turn.role === 'user').map(turn => turn.content);
  const retrievalQuestion = readingQuestion(chart, question, previous);
  // readingQuestion appends the previous topic for a follow-up. Keep it distinct
  // from the latest request so it cannot read like a second task for the model.
  const context = retrievalQuestion.slice(question.length).trim();
  const content = context
    ? `Câu hỏi hiện tại:\n${latest}\n\nCâu hỏi trước được nhắc tiếp:\n${context}`
    : latest;
  const messages: ChatTurn[] = [...turns.slice(0, -1), { role: 'user', content }];
  return { question, retrievalQuestion, turns, messages };
}
