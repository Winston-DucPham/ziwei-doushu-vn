'use client';
import { usePeerReview } from './usePeerReview';

/** Nút bật/tắt kiểm định chéo đa tác tử cho câu trả lời AI. */
export default function PeerReviewToggle({ disabled }: { disabled?: boolean }) {
  const { enabled, locked, toggle } = usePeerReview();
  const title = locked
    ? 'Máy chủ đã cố định chế độ kiểm định chéo.'
    : enabled
      ? 'Đang bật: câu trả lời được đối chiếu lá số và kiểm định chéo trước khi hiển thị (chậm hơn, không hiện từng chữ).'
      : 'Đang tắt: câu trả lời hiển thị ngay khi đang viết, chưa qua kiểm định chéo.';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      onClick={toggle}
      disabled={disabled || locked}
      title={title}
      className="flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
      style={{
        background: enabled ? 'rgba(212,168,67,0.12)' : 'transparent',
        border: `1px solid ${enabled ? 'rgba(212,168,67,0.3)' : 'var(--t-border)'}`,
        color: enabled ? 'var(--t-gold)' : 'var(--t-faint)',
      }}
    >
      <span
        aria-hidden="true"
        className="relative inline-block h-3 w-5 rounded-full transition-colors"
        style={{ background: enabled ? 'rgba(212,168,67,0.6)' : 'var(--t-border)' }}
      >
        <span
          className="absolute top-0.5 h-2 w-2 rounded-full bg-white transition-all"
          style={{ left: enabled ? '0.625rem' : '0.125rem' }}
        />
      </span>
      Kiểm định chéo: {enabled ? 'Bật' : 'Tắt'}
    </button>
  );
}
