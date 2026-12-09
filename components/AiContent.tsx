'use client';
import { useId, useState } from 'react';
import type { AnswerSources } from '@/lib/ai/read-answer';

/** Render AI markdown: **【Title】** → gold header, **bold** → strong */
export default function AiContent({ text, streaming, sources = {} }: { text: string; streaming?: boolean; sources?: AnswerSources }) {
  const id = useId();
  const [opened, setOpened] = useState('');
  const selected = sources[opened];
  function withSources(content: string) {
    return content.split(/(\[(?:Mẫu README|Thiên Kỷ|Dataset v4|Lá số) · [^\]\n]+\])/g).map((part, i) => {
      const source = sources[part];
      if (!source) return part;
      const external = source.url?.startsWith('https://www.bilibili.com/video/');
      return <a key={i} className="underline underline-offset-2" href={external ? source.url : '#' + id}
        target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}
        onClick={external ? undefined : () => {
          setOpened(part);
          const details = document.getElementById(id)?.querySelector('details');
          if (details) details.open = true;
        }}>{part}</a>;
    });
  }
  const lines = text.split('\n');
  return (
    <div className="space-y-0.5">
      {lines.map((line, i) => {
        const sectionMatch = line.match(/^\*\*【(.+?)】\*\*$/);
        if (sectionMatch) {
          return (
            <div key={i} className="pt-3 pb-0.5 first:pt-0">
              <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--t-gold)' }}>
                【{sectionMatch[1]}】
              </span>
            </div>
          );
        }
        if (line.trim() === '') return <div key={i} className="h-1" />;
        const labels = new Set<string>();
        const prose = line.replace(/\[(?:Mẫu README|Thiên Kỷ|Dataset v4|Lá số) · [^\]\n]+\]/g, label => {
          if (!sources[label]) return label;
          labels.add(label);
          return '';
        }).trimEnd();
        const parts = prose.split(/\*\*(.+?)\*\*/);
        return (
          <div key={i} className="text-[13px] leading-relaxed" style={{ color: 'var(--t-text2)' }}>
            {parts.map((part, j) => j % 2 === 0
              ? <span key={j}>{part}</span>
              : <strong key={j} style={{ color: 'var(--t-text)' }}>{part}</strong>
            )}
            {labels.size > 0 && (
              <details className="my-1 text-[11px]">
                <summary className="cursor-pointer">Xem nguồn ({labels.size})</summary>
                {Array.from(labels, label => <div key={label}>{withSources(label)}</div>)}
              </details>
            )}
          </div>
        );
      })}
      <div id={id}>
        {selected && <details key={opened} open className="mt-2 text-xs">
          <summary>{opened.slice(1, -1)}</summary>
          <pre className="whitespace-pre-wrap break-words">{selected.excerpt}</pre>
        </details>}
      </div>
      {streaming && (
        <span
          className="inline-block w-1.5 h-3 ml-0.5 animate-pulse rounded-sm align-middle"
          style={{ background: 'var(--t-gold)', opacity: 0.6 }}
        />
      )}
    </div>
  );
}
