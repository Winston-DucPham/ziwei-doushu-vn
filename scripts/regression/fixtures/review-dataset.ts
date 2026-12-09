/**
 * Curated regression dataset for the deterministic chart check (real chart 2001-07-25, giờ Sửu, nam —
 * Huynh Đệ: Thái Âm hãm, Hữu Bật, Văn Khúc Hóa Khoa, Triệt). Each case states the strongest severity
 * the checker must report (`clean` = no blocking finding) and a pattern its explanation must match.
 * Add a case whenever a real-world false positive / false negative is found.
 */
import { VALID, NO_TRIET } from './huynh-de-2001';

export interface DatasetCase { name: string; answer: string; question?: string; expect: 'clean' | 'major' | 'critical'; match?: RegExp }

export const REVIEW_DATASET: DatasetCase[] = [
  { name: 'correct full reading', answer: VALID, expect: 'clean' },
  { name: 'timing-layer Tứ Hóa is not a natal error', answer: VALID + '\nNăm 2026 lưu niên Văn Khúc Hóa Kỵ có thể làm lời nói dễ hiểu lầm.', expect: 'clean' },
  { name: 'monthly transformations cited with [Lá số · Lưu nguyệt]', answer: VALID + '\n- Thiên Cơ Hóa Kỵ tại cung Phu Thê bản mệnh. [Lá số · Lưu nguyệt]', expect: 'clean' },
  { name: 'negated brightness is not a claim', answer: VALID + '\nNhận định riêng cho Thái Âm miếu không áp dụng ở đây.', expect: 'clean' },
  { name: 'decorated real label is only a format issue', answer: VALID + '\nXem thêm [Lá số · Huynh Đệ 4–13 tuổi].', expect: 'clean' },
  // Real-world false positives found in local traces (2026-11-23):
  { name: '"không được áp dụng" negates the brightness claim', answer: VALID + '\nCâu cảnh báo dành cho Thái Âm miếu không được áp dụng ở đây.', expect: 'clean' },
  { name: '"không có X đồng cung" is true when X sits in the trine', answer: VALID + '\nHữu Bật ở đây không có Tả Phù đồng cung, nên cần xét Tả Phù hội chiếu từ Điền Trạch.', expect: 'clean' },
  { name: 'negation about another named palace uses that palace as anchor', answer: VALID + '\nKình Dương ở Quan Lộc cũng không có Tả Phù giải.', expect: 'clean' },
  { name: 'quoted source rule is not a chart claim', answer: VALID + '\nTư liệu ghi Hữu Bật đơn thủ "hung chiếu phát (không có Tả Phù để giải)" [Dataset v4 · Huynh đệ].', expect: 'clean' },
  { name: 'palace alias label is only a format issue', answer: VALID + '\nXem [Lá số · Giao Hữu].', expect: 'clean' },
  { name: 'wrong star placement', answer: VALID.replace('Thái Âm hãm tọa thủ cung Huynh Đệ', 'Thái Âm hãm tọa thủ cung Phu Thê'), expect: 'critical', match: /Sai vị trí sao/ },
  { name: 'wrong brightness', answer: VALID.replace('Thái Âm hãm tọa thủ', 'Thái Âm miếu tọa thủ'), expect: 'critical', match: /độ sáng/ },
  { name: 'wrong natal Tứ Hóa', answer: VALID.replace('Hữu Bật và Văn Khúc Hóa Khoa [Lá số · Huynh Đệ]', 'Hữu Bật và Văn Khúc Hóa Kỵ [Lá số · Huynh Đệ]'), expect: 'critical', match: /Tứ Hóa/ },
  { name: 'Triệt in the wrong palace', answer: VALID.replace('Triệt nằm tại cung Huynh Đệ', 'Triệt nằm tại cung Quan Lộc'), expect: 'critical', match: /Triệt/ },
  { name: 'pair star wrongly declared absent', answer: VALID + '\nHữu Bật đơn thủ, không có Tả Phù hỗ trợ.', expect: 'critical', match: /Tả Phù/ },
  { name: 'fabricated Thiên Kỷ citation', answer: VALID + '\nTheo sách cổ [Thiên Kỷ · P99 · 00:00:01].', expect: 'critical', match: /Trích dẫn/ },
  { name: 'omitted Triệt sitting in the palace', answer: NO_TRIET, expect: 'major', match: /Triệt/ },
  { name: 'missing tam phương tứ chính', answer: VALID.replace(/Đối cung Nô Bộc[^\n]*\n/, '').replace('Tả Phù ở Điền Trạch hội chiếu nên Hữu Bật không đơn độc hoàn toàn [Lá số · Điền Trạch].', ''), expect: 'major', match: /đối cung và tam hợp/ },
  { name: 'unrequested practical advice', answer: VALID + '\nBạn nên đầu tư cùng anh em, hãy lập kế hoạch tài chính chung và nên cân nhắc quản lý rủi ro.', expect: 'major', match: /lời khuyên/ },
  { name: 'thin reading without sections', answer: 'Thái Âm hãm tọa thủ cung Huynh Đệ, có Văn Khúc Hóa Khoa và Triệt; đối cung Nô Bộc, tam hợp Điền Trạch [Lá số · Huynh Đệ].', expect: 'major', match: /Thiếu mục/ },
];
