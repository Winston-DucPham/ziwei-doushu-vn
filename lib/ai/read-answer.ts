export type AnswerSources = Record<string, { excerpt: string; url?: string }>;

/** Read the answer text from /api/interpret, retaining SSE lines split across chunks. */
/** Non-text events from review mode: progress `stage` and the final `review` summary. */
export interface AnswerEvent { stage?: string; review?: { status: string; score: number | null; threshold: number; revisions: number } }

export async function* readAnswer(body: ReadableStream<Uint8Array>, onSources?: (sources: AnswerSources) => void, onEvent?: (event: AnswerEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      const lines = (pending + decoder.decode(value, { stream: !done })).split('\n');
      pending = done ? '' : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return;
        const event = JSON.parse(payload);
        if (event.sources) onSources?.(event.sources);
        if (event.stage || event.review) onEvent?.({ stage: event.stage, review: event.review });
        const text = event.delta?.text;
        if (typeof text === 'string' && text) yield text;
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}
