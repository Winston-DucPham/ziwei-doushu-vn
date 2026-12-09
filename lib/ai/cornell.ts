import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

interface Rule { kind: 'cornell' | 'sample'; label: string; text: string; visuals: string[] }

const clockSeconds = (time: string) => time.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0);

async function readEpisode(root: string, episode: string, gallery: Map<string, string>): Promise<Rule[]> {
  const dir = path.join(root, episode);
  const note = await readFile(path.join(dir, episode + '-康奈尔笔记.md'), 'utf8');
  const rules = note.split(/^\*\*通用规则\*\*\s*$/m)[1]?.split(/^\*\*|^## /m)[0] ?? '';
  const visuals: { start: number; end: number; caption: string }[] = [];
  const result: Rule[] = [];
  // Only include redraws actually published alongside the notes.
  for (const row of note.split('\n')) {
    if (!row.startsWith('|') || !row.includes('<img ')) continue;
    const time = row.match(/\[(\d\d:\d\d:\d\d)/g);
    if (!time?.length) continue;
    for (const img of row.matchAll(/<img src="([^"]+)"[^>]* alt="([^"]+)"/g)) {
      const title = gallery.get(episode + '/' + img[1]);
      if (title) {
        // The README illustration links to this very question in the original notes.
        const before = row.slice(0, img.index);
        const blocks = before.split('<br>');
        const evidence = blocks.find(block => /\[\d\d:\d\d:\d\d/.test(block));
        const stamp = evidence?.match(/\[(\d\d:\d\d:\d\d)/)?.[1];
        if (evidence && stamp) result.push({ kind: 'sample', label: `[Mẫu README · ${episode} · ${stamp}]`,
          text: title + '\n' + evidence.replace(/^.*?\|\s*〔/, '〔'), visuals: [img[2]] });
      }
      visuals.push({ start: clockSeconds(time[0].slice(1)), end: clockSeconds(time[time.length - 1].slice(1)),
        caption: img[2] + ' (' + img[1] + ')' });
    }
  }
  for (const link of note.matchAll(/\]\((图\/命盘-[^()\n]+\.json)\)/g)) {
    const example = JSON.parse(await readFile(path.join(dir, link[1]), 'utf8'));
    for (const segment of example.视频段 ?? []) {
      visuals.push({ start: segment.起秒, end: segment.止秒, caption: '讲义命例（仅供示范）: ' + segment.命例 + ' (' + link[1] + ')' });
    }
  }
  for (const line of rules.split('\n')) {
    const ref = line.match(/\[(\d\d:\d\d:\d\d)(?:[–—-](\d\d:\d\d:\d\d))?\]\(https:\/\/www\.bilibili\.com\//);
    if (!line.startsWith('- ') || !ref) continue;
    const start = clockSeconds(ref[1]), end = clockSeconds(ref[2] ?? ref[1]);
    result.push({ kind: 'cornell', label: `[Thiên Kỷ · ${episode} · ${ref[1]}]`, text: line.slice(2),
      visuals: [...new Set(visuals.filter(v => v.start <= end && v.end >= start).map(v => v.caption))].slice(0, 2) });
  }
  return result;
}

let index: Promise<Rule[]> | undefined;
export async function cornellReferences(terms: Map<string, number>) {
  const root = path.join(process.cwd(), 'research/nishi-video-reading/康奈尔笔记');
  index ??= Promise.all([readdir(root), readFile(path.join(process.cwd(), 'README.md'), 'utf8')]).then(async ([entries, readme]) => {
    const gallery = new Map<string, string>();
    for (const img of readme.matchAll(/<img src="\.\/research\/nishi-video-reading\/康奈尔笔记\/(P\d+\/图\/[^"]+\.svg)"[^>]* alt="([^"]+)"/g)) {
      gallery.set(img[1], img[2]);
    }
    return (await Promise.all(entries.filter(name => /^P\d+$/.test(name)).sort().map(name => readEpisode(root, name, gallery)))).flat();
  }).catch(error => { index = undefined; throw error; });
  const rules = await index;
  const ranked = rules.map(rule => ({ rule, score: [...terms].reduce((sum, [word, weight]) =>
    sum + ((rule.text.includes(word) || (rule.kind === 'sample' && rule.visuals.some(v => v.includes(word)))) ? weight : 0), 0) }))
    .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).map(hit => hit.rule);
  return [...ranked.filter(rule => rule.kind === 'cornell').slice(0, 4), ...ranked.filter(rule => rule.kind === 'sample').slice(0, 2)];
}
