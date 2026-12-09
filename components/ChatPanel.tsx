'use client';
import { useState, useRef, useEffect } from 'react';
import AiContent from './AiContent';
import ReadingPending from './ReadingPending';
import PeerReviewToggle from './PeerReviewToggle';
import { useReading } from './useReading';
import { motion, AnimatePresence } from 'framer-motion';
import type { ZiweiChart } from '@/lib/ziwei/types';


interface ChatPanelProps {
  chart: ZiweiChart;
}

const PRESET_QUESTIONS = [
  'Tổng quan mệnh cách và tính cách của tôi ra sao?',
  'Vận tình cảm và hôn nhân của tôi như thế nào?',
  'Sự nghiệp và tài vận của tôi như thế nào? Hướng phù hợp là gì?',
  'Vận trình đại hạn hiện tại của tôi ra sao?',
  'Sức khỏe của tôi cần lưu ý điều gì?',
  'Vận trình lưu niên năm nay như thế nào?',
];

export default function ChatPanel({ chart }: ChatPanelProps) {
  const { messages, loading, stage, send, stop } = useReading(chart);
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const sendMessage = (text: string) => {
    if (send(text)) setInput('');
  };

  return (
    <div className="flex flex-col h-full rounded-xl overflow-hidden card-glass">
      {/* 标题 */}
      <div className="px-4 py-3 flex-shrink-0 flex items-start justify-between gap-2" style={{ borderBottom: '1px solid var(--t-border)' }}>
        <div>
          <h3 className="text-xs font-medium tracking-widest" style={{ color: 'var(--t-gold)' }}>Giải đọc lá số AI</h3>
          <p className="text-[10px] mt-0.5" style={{ color: 'var(--t-faint)' }}>Theo lá số và Dataset v4</p>
        </div>
        <PeerReviewToggle disabled={loading} />
      </div>

      {/* 消息列表 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
        {messages.length === 0 && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center py-8">
            <div className="text-4xl mb-3" style={{ color: 'var(--t-gold)', opacity: 0.15 }}>✦</div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--t-faint)' }}>
              Lá số đã được lập. Hỏi trực tiếp<br />
              hoặc chọn câu hỏi gợi ý bên dưới.
            </p>
          </motion.div>
        )}

        <AnimatePresence>
          {messages.map((msg, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className="max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
                style={msg.role === 'user' ? {
                  background: 'rgba(212,168,67,0.1)',
                  border: '1px solid rgba(212,168,67,0.2)',
                  color: 'var(--t-gold)',
                } : {
                  background: 'var(--t-card)',
                  border: '1px solid var(--t-border)',
                  color: 'var(--t-text)',
                }}
              >
                {msg.role === 'assistant' && (
                  <div className="text-[10px] mb-1" style={{ color: 'var(--t-faint)' }}>Thầy Tử Vi ·</div>
                )}
                <div className="whitespace-pre-wrap text-xs leading-relaxed">
                  {msg.role === 'assistant'
                    ? <AiContent text={msg.content} sources={msg.sources} streaming={loading && i === messages.length - 1} />
                    : msg.content}
                </div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {messages[messages.length - 1]?.stopped && (
          <p role="status" className="text-xs" style={{ color: 'var(--t-faint)' }}>Đã dừng trả lời.</p>
        )}
        {loading && messages[messages.length - 1]?.role === 'user' && <ReadingPending stage={stage} />}
      </div>

      {/* 预设问题 */}
      {messages.length === 0 && (
        <div className="px-3 pb-2 flex-shrink-0">
          <div className="grid grid-cols-2 gap-1.5">
            {PRESET_QUESTIONS.map((q, i) => (
              <button
                key={i}
                onClick={() => sendMessage(q)}
                disabled={loading}
                className="text-left text-[10px] rounded-lg px-2.5 py-2 transition-all line-clamp-2"
                style={{
                  color: 'var(--t-text2)',
                  border: '1px solid var(--t-border)',
                  background: 'transparent',
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.borderColor = 'rgba(212,168,67,0.3)';
                  e.currentTarget.style.color = 'var(--t-gold)';
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.borderColor = 'var(--t-border)';
                  e.currentTarget.style.color = 'var(--t-text2)';
                }}
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 输入框 */}
      <div className="px-3 pb-3 pt-2 flex-shrink-0" style={{ borderTop: '1px solid var(--t-border)' }}>
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendMessage(input)}
            placeholder="Nhập câu hỏi, ví dụ: Vận tình cảm của tôi như thế nào?"
            disabled={loading}
            className="flex-1 rounded-lg px-3 py-2 text-xs focus:outline-none transition-colors"
            style={{
              background: 'var(--t-card)',
              border: '1px solid var(--t-border)',
              color: 'var(--t-text)',
            }}
          />
          <button
            onClick={loading ? stop : () => sendMessage(input)}
            disabled={!loading && !input.trim()}
            className="px-3 py-2 rounded-lg text-xs font-medium transition-all disabled:opacity-30 disabled:cursor-not-allowed"
            style={{
              background: 'rgba(212,168,67,0.15)',
              border: '1px solid rgba(212,168,67,0.25)',
              color: 'var(--t-gold)',
            }}
          >
            {loading ? 'Dừng' : 'Giải đọc'}
          </button>
        </div>
      </div>
    </div>
  );
}
