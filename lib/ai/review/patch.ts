/**
 * Edit-based revisions: the generator returns only FIND/REPLACE blocks instead of re-writing
 * the whole interpretation (far fewer output tokens → faster revision rounds).
 *
 *   <<<<<<< FIND
 *   exact text from the draft
 *   =======
 *   replacement text
 *   >>>>>>> END
 */

export interface Edit { find: string; replace: string }
export interface PatchResult { text: string; applied: number; failed: number }

const BLOCK = /<{7}\s*FIND\s*\n([\s\S]*?)\n={7}\s*\n([\s\S]*?)\n?>{7}\s*END/g;

export function parseEdits(output: string): Edit[] {
  return [...output.matchAll(BLOCK)].map(m => ({ find: m[1], replace: m[2] })).filter(e => e.find.trim());
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Apply edits in order: exact match first, then a whitespace-tolerant match. Unmatched edits are skipped. */
export function applyEdits(draft: string, edits: Edit[]): PatchResult {
  let text = draft;
  let applied = 0;
  for (const { find, replace } of edits) {
    const at = text.indexOf(find);
    if (at >= 0) {
      text = text.slice(0, at) + replace + text.slice(at + find.length);
      applied++;
      continue;
    }
    const tokens = find.trim().split(/\s+/).map(esc);
    const m = tokens.length ? new RegExp(tokens.join('\\s+')).exec(text) : null;
    if (m) {
      text = text.slice(0, m.index) + replace + text.slice(m.index + m[0].length);
      applied++;
    }
  }
  return { text, applied, failed: edits.length - applied };
}

/**
 * Interpret a revision response: edits when present, a full rewrite when the model ignored
 * the edit format but returned a complete answer, otherwise null (caller falls back to rewrite).
 */
export function resolveRevision(draft: string, output: string): (PatchResult & { mode: 'patch' | 'rewrite' }) | null {
  const edits = parseEdits(output);
  if (edits.length) {
    const r = applyEdits(draft, edits);
    return r.applied ? { ...r, mode: 'patch' } : null;
  }
  const looksComplete = output.trim().length >= draft.trim().length * 0.5 && !/^<{7}|^={7}|^>{7}/m.test(output);
  return looksComplete ? { text: output.trim(), applied: 0, failed: 0, mode: 'rewrite' } : null;
}
