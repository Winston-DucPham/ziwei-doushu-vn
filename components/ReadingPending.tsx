const STAGES: Record<string, string> = {
  generating: 'Đang soạn luận giải…',
  checking: 'Đang đối chiếu với lá số…',
  reviewing: 'Đang kiểm định chéo…',
  critic: 'Đang so sánh hai bản luận giải độc lập…',
  revising: 'Đang sửa theo góp ý kiểm định…',
};

export default function ReadingPending({ stage }: { stage?: string | null }) {
  return (
    <div role="status" className="flex items-center gap-2 py-2 text-xs" style={{ color: 'var(--t-text2)' }}>
      <span aria-hidden="true" className="reading-pending-dots"><i /><i /><i /></span>
      {(stage && STAGES[stage]) || 'Đang chuẩn bị câu trả lời…'}
    </div>
  );
}
