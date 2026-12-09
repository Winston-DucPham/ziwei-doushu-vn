/**
 * Review pipeline configuration (all from env, read per request so tests can flip them).
 *
 *   AI_REVIEW_MODE            off | review | strict      (default review; off for explicit legacy operation)
 *                             review: Generator → Reviewer → gate → (revise)…
 *                             strict: Generator A ∥ Interpreter B → Critic → gate → (revise)…
 *   AI_REVIEW_THRESHOLD       pass mark 90–100            (default 90)
 *   The loop runs until PASS; these are safety bounds, not targets:
 *   AI_REVIEW_MAX_REVISIONS   revision iterations        (default 2, max 10)
 *   AI_REVIEW_MAX_FRESH       extra independent generations on stagnation (default 0, max 5)
 *   AI_REVIEW_BUDGET_MS       wall-clock budget for the whole review (default 900000 = 15 min)
 *   AI_REVIEW_TOKEN_BUDGET    input+output tokens across all agents (default 200000; 0 = no limit)
 *   AI_REVIEW_COST_BUDGET_USD reported cost across all agents (default 0 = no limit; only providers that report cost)
 *   AI_REVIEW_MIN_IMPROVEMENT points a round must gain over the best draft (default 2)
 *   AI_REVIEW_STALL_LIMIT     consecutive low-gain rounds before switching strategy (default 2)
 *   AI_REVIEW_FINAL_AUDIT     1 → a passing draft must also pass one more independent audit (default 0)
 *   AI_REVIEW_CONCISE         1 (default): generator gets the engine checklist + a length target (fewer tokens, first-pass PASS)
 *   AI_REVIEW_TARGET_CHARS    length target for the answer in review mode (default 2400 characters)
 *   AI_REVIEW_REVISION        patch | rewrite            (default patch: generator returns edits, not a full rewrite)
 *   AI_REVIEW_TIMEOUT_MS      per agent call             (default 240000)
 *   AI_REVIEW_LANES           parallel | single          (default parallel: structure lane ∥ interpretation lane)
 *   AI_REVIEW_ON_BLOCK        withhold | mark            (default withhold: never show an answer with critical errors)
 *   AI_REVIEW_EXPOSE          1 → full findings in the SSE `review` event (debug only; default: status summary only)
 *   AI_REVIEW_ALLOW_CLIENT    0 → ignore the UI toggle (request `review: boolean`); default 0
 *   AI_<ROLE>_PROVIDER        provider for REVIEWER / INTERPRETER_B / CRITIC (default: AI_PROVIDER)
 *   AI_<ROLE>_MODEL           model override for GENERATOR / REVIEWER / INTERPRETER_B / CRITIC
 *   AI_<ROLE>_EFFORT          low | medium | high | xhigh | max (anthropic, codex; ignored by claude-code / zai)
 *                             defaults: INTERPRETER_B=low, others = provider default
 *   AI_INTERPRETER_B_BRIEF    1 (default): B writes compact evidence bullets instead of a full answer
 * Model / effort apply to the first provider of the agent's chain only; fallbacks use their own defaults.
 */

export type ReviewMode = 'off' | 'review' | 'strict';
export type AgentRole = 'generator' | 'reviewer' | 'interpreter_b' | 'critic';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface ReviewConfig {
  mode: ReviewMode;
  threshold: number;
  maxRevisions: number;
  maxFresh: number;
  budgetMs: number;
  tokenBudget: number;
  costBudgetUsd: number;
  minImprovement: number;
  stallLimit: number;
  finalAudit: boolean;
  concise: boolean;
  targetChars: number;
  revision: 'patch' | 'rewrite';
  briefB: boolean;
  timeoutMs: number;
  parallelLanes: boolean;
  onBlock: 'withhold' | 'mark';
  expose: boolean;
}

const num = (v: string | undefined, fallback: number, min: number, max: number) => {
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function reviewConfig(env: NodeJS.ProcessEnv = process.env): ReviewConfig {
  const m = (env.AI_REVIEW_MODE ?? 'review').trim().toLowerCase();
  return {
    mode: m === 'off' || m === 'strict' ? m : 'review',
    threshold: num(env.AI_REVIEW_THRESHOLD, 90, 90, 100),
    maxRevisions: Math.floor(num(env.AI_REVIEW_MAX_REVISIONS, 2, 0, 10)),
    maxFresh: Math.floor(num(env.AI_REVIEW_MAX_FRESH, 0, 0, 5)),
    budgetMs: num(env.AI_REVIEW_BUDGET_MS, 900_000, 60_000, 60 * 60_000),
    tokenBudget: Math.floor(num(env.AI_REVIEW_TOKEN_BUDGET, 200_000, 0, 1e9)),
    costBudgetUsd: num(env.AI_REVIEW_COST_BUDGET_USD, 0, 0, 1000),
    minImprovement: num(env.AI_REVIEW_MIN_IMPROVEMENT, 2, 0, 50),
    stallLimit: Math.floor(num(env.AI_REVIEW_STALL_LIMIT, 2, 1, 10)),
    finalAudit: env.AI_REVIEW_FINAL_AUDIT === '1',
    concise: env.AI_REVIEW_CONCISE !== '0',
    targetChars: Math.floor(num(env.AI_REVIEW_TARGET_CHARS, 2400, 600, 20_000)),
    revision: env.AI_REVIEW_REVISION === 'rewrite' ? 'rewrite' : 'patch',
    briefB: env.AI_INTERPRETER_B_BRIEF !== '0',
    timeoutMs: num(env.AI_REVIEW_TIMEOUT_MS, 240_000, 5_000, 15 * 60_000),
    parallelLanes: (env.AI_REVIEW_LANES ?? 'parallel').trim().toLowerCase() !== 'single',
    onBlock: env.AI_REVIEW_ON_BLOCK === 'mark' ? 'mark' : 'withhold',
    expose: env.AI_REVIEW_EXPOSE === '1',
  };
}

const DEFAULT_EFFORT: Partial<Record<AgentRole, Effort>> = { interpreter_b: 'low' };

/** Provider id + model + effort for an agent role; undefined → caller's defaults. */
export function agentTarget(role: AgentRole, env: NodeJS.ProcessEnv = process.env) {
  const key = role.toUpperCase();
  const effort = env[`AI_${key}_EFFORT`]?.trim().toLowerCase() as Effort | undefined;
  return {
    provider: role === 'generator' ? undefined : env[`AI_${key}_PROVIDER`]?.trim().toLowerCase() || undefined,
    model: env[`AI_${key}_MODEL`]?.trim() || undefined,
    effort: effort && EFFORTS.includes(effort) ? effort : DEFAULT_EFFORT[role],
  };
}

/** Whether the UI toggle may override AI_REVIEW_MODE. */
export const clientMayToggle = (env: NodeJS.ProcessEnv = process.env) => env.AI_REVIEW_ALLOW_CLIENT === '1';

/**
 * Apply the UI toggle (request body `review: boolean`) on top of the env config.
 * true → keep the configured mode, or `review` when the env has it off; false → off.
 */
export function withClientChoice(cfg: ReviewConfig, requested: boolean | undefined, env: NodeJS.ProcessEnv = process.env): ReviewConfig {
  if (requested === undefined || !clientMayToggle(env)) return cfg;
  return { ...cfg, mode: requested ? (cfg.mode === 'off' ? 'review' : cfg.mode) : 'off' };
}
