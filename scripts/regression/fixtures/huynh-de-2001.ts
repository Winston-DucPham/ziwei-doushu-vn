/**
 * Fixture answers for the real chart 2001-07-25, giờ Sửu, nam — cung Huynh Đệ (Tỵ):
 * Thái Âm hãm, Hữu Bật, Văn Khúc Hóa Khoa, Triệt Không; đối cung Nô Bộc, tam hợp Điền Trạch + Tật Ách.
 * VALID cites only labels that /api/interpret really supplies for this chart.
 */
export const VALID = `**【Tổng quan bản chất】**
Cung Huynh Đệ cho thấy duyên anh chị em có sự gắn bó về tinh thần nhưng không dễ gần gũi thường xuyên [Lá số · Huynh Đệ].

**【Giải mã cách cục】**
Thái Âm hãm tọa thủ cung Huynh Đệ, đồng cung với Hữu Bật và Văn Khúc Hóa Khoa [Lá số · Huynh Đệ].
Triệt nằm tại cung Huynh Đệ nên ánh sáng vốn yếu của Thái Âm càng khó bộc lộ, nhưng không thể vì thế mà nói Văn Khúc Hóa Khoa bị xóa bỏ [Lá số · Tuần/Triệt].
Đối cung Nô Bộc có Thiên Cơ chiếu sang; tam hợp Điền Trạch có Thái Dương Hóa Quyền, Thiên Lương, Tả Phù, Văn Xương Hóa Kỵ, còn Tật Ách vô chính diệu [Lá số · Nô Bộc] [Lá số · Điền Trạch] [Lá số · Tật Ách].

**【Luận giải chuyên sâu】**
Tình cảm anh chị em thiên về thấu hiểu lặng lẽ: mỗi người có tính cách và con đường riêng, sự khác biệt rõ, nhưng khi cần vẫn có thể hỗ trợ tinh thần [Lá số · Huynh Đệ] [Dataset v4 · Huynh đệ].

**【Mặt thuận và mặt nghịch】**
Hữu Bật và Văn Khúc Hóa Khoa giúp giao tiếp mềm mại, dễ hòa giải khi có bất đồng; Thái Âm hãm gặp Triệt khiến sự gần gũi khó duy trì đều đặn. Tả Phù ở Điền Trạch hội chiếu nên Hữu Bật không đơn độc hoàn toàn [Lá số · Điền Trạch].

**【Diễn biến theo thời gian】**
Theo thời gian, khi mỗi người trưởng thành, quan hệ có thể thay đổi; dữ liệu đã cấp chưa đủ để định thời điểm cụ thể.

**【Tổng kết mệnh lý】**
Duyên huynh đệ có thật nhưng thiên về tinh thần; mức độ ảnh hưởng của Triệt không thể khẳng định chắc chắn.`;

/** VALID with every Tuần/Triệt reference removed. */
export const NO_TRIET = VALID
  .replace(/Triệt nằm tại[^\n]*\n/, '')
  .replace(' gặp Triệt', '')
  .replace('mức độ ảnh hưởng của Triệt không thể khẳng định chắc chắn', 'phần còn lại cần thêm dữ liệu');

