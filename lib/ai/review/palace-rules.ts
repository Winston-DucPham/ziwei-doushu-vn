/**
 * Palace-specific review rules for all 12 palaces.
 *
 * Authoritative meanings stay in `PALACE_READING` (lib/ai/palace-reading.ts); this file extends them
 * with checkable dimensions (Vietnamese keyword patterns for the deterministic check, Chinese
 * labels for the reviewer prompt) and the over-reach each palace forbids.
 */

export interface PalaceDimension {
  id: string;
  label: string;         // shown to the reviewer (Chinese, matching PALACE_READING)
  pattern: RegExp;       // Vietnamese wording that shows the dimension was addressed
}

export interface PalaceRule {
  palace: string;        // Hán base name (no 宫, 交友 for 仆役)
  dimensions: PalaceDimension[];
  /** Assertions the palace reading must not make; matched against the answer. */
  forbidden: { label: string; pattern: RegExp }[];
  /** Other palaces the reading should consult (besides tam phương tứ chính). */
  consult: string[];
}

const d = (id: string, label: string, pattern: RegExp): PalaceDimension => ({ id, label, pattern });

export const PALACE_RULES: Record<string, PalaceRule> = {
  命: {
    palace: '命',
    dimensions: [
      d('temperament', '气质与性格', /tính cách|khí chất|tính khí|bản tính|cá tính/i),
      d('cognition', '认知与意志', /suy nghĩ|nhận thức|ý chí|lý trí|tư duy|quyết đoán/i),
      d('autonomy', '自主性与身份认同', /tự chủ|độc lập|bản sắc|bản thân|con người/i),
      d('conflict', '性格矛盾', /mâu thuẫn|giằng co|hai mặt|trái ngược|giằng xé/i),
      d('growth', '与外界互动中的成长', /trưởng thành|phát triển|rèn luyện|học hỏi|thay đổi/i),
    ],
    forbidden: [],
    consult: ['福德', '迁移'],
  },
  兄弟: {
    palace: '兄弟',
    dimensions: [
      d('closeness', '手足缘分与亲疏', /thân thiết|gắn bó|gần gũi|xa cách|thân sơ|duyên/i),
      d('harmony', '和睦、冲突与相互理解', /hòa thuận|xung đột|mâu thuẫn|bất đồng|thấu hiểu|cảm thông|va chạm/i),
      d('support', '精神支持与实际帮助', /hỗ trợ|nâng đỡ|giúp đỡ|chỗ dựa|chia sẻ|đùm bọc/i),
      d('difference', '性格与人生路径差异', /khác biệt|khác nhau|con đường riêng|tính cách/i),
      d('evolution', '关系随时间的变化与可能的分离', /theo thời gian|giai đoạn|về sau|thay đổi|chia xa|xa nhau|lớn lên/i),
    ],
    forbidden: [
      { label: '推定手足人数或性别', pattern: /có (?:\d+|một|hai|ba|bốn|năm) (?:anh|chị|em)|(?:anh|chị|em) (?:trai|gái) (?:sẽ|chắc chắn)/i },
    ],
    consult: ['命', '父母'],
  },
  夫妻: {
    palace: '夫妻',
    dimensions: [
      d('attraction', '吸引与亲密', /hấp dẫn|thu hút|thân mật|gần gũi|tình cảm|lãng mạn/i),
      d('partner', '伴侣形象', /người phối ngẫu|bạn đời|người ấy|đối phương|hình mẫu|vợ|chồng/i),
      d('compatibility', '理解与情感契合', /thấu hiểu|hòa hợp|đồng điệu|tương hợp|cảm thông/i),
      d('conflict', '冲突与和解条件', /xung đột|mâu thuẫn|bất đồng|hòa giải|va chạm|căng thẳng/i),
      d('evolution', '不同阶段的变化', /giai đoạn|theo thời gian|về sau|thay đổi|trước và sau/i),
    ],
    forbidden: [
      { label: '断言外遇或离婚', pattern: /(?:chắc chắn|sẽ) (?:ly hôn|ngoại tình|đổ vỡ)/i },
    ],
    consult: ['命', '福德'],
  },
  子女: {
    palace: '子女',
    dimensions: [
      d('bond', '子女缘与亲疏', /duyên|gắn bó|thân thiết|gần gũi|xa cách/i),
      d('image', '子女形象', /tính cách|hình ảnh|con cái|thế hệ sau/i),
      d('difference', '两代传承与差异', /khác biệt|truyền thừa|kế thừa|thế hệ/i),
      d('evolution', '牵挂与关系变化', /lo lắng|bận lòng|thay đổi|theo thời gian|giai đoạn/i),
    ],
    forbidden: [
      { label: '断定生育能力、人数或性别', pattern: /(?:sẽ|chắc chắn) có (?:\d+|một|hai|ba) (?:con|người con)|(?:hiếm muộn|vô sinh) (?:là|chắc)|con (?:trai|gái) (?:đầu|sẽ)/i },
    ],
    consult: ['田宅', '夫妻'],
  },
  财帛: {
    palace: '财帛',
    dimensions: [
      d('relation', '与物质的关系', /quan niệm|thái độ|cách nhìn|mối quan hệ với (?:tiền|vật chất)/i),
      d('creation', '创造与积累', /tạo ra|tích lũy|kiếm|nguồn thu/i),
      d('fluctuation', '得失起伏', /thăng trầm|được mất|biến động|lên xuống|hao/i),
      d('security', '自主性与安全感', /an toàn|an tâm|tự chủ|bất an/i),
    ],
    forbidden: [],
    consult: ['田宅', '福德'],
  },
  疾厄: {
    palace: '疾厄',
    dimensions: [
      d('feeling', '传统象征下的身心感受', /cơ thể|thân thể|tinh thần|thể chất|sức khỏe/i),
      d('vulnerability', '脆弱处', /yếu|nhạy cảm|dễ (?:mệt|căng)/i),
      d('resilience', '逆境应对与恢复', /phục hồi|hồi phục|vượt qua|ứng phó/i),
    ],
    forbidden: [
      { label: '诊断或断定事故', pattern: /(?:sẽ|chắc chắn) (?:mắc|bị) (?:bệnh|ung thư|tai nạn)|chẩn đoán/i },
    ],
    consult: ['命', '福德'],
  },
  迁移: {
    palace: '迁移',
    dimensions: [
      d('image', '外在形象与内心的差别', /bên ngoài|hình ảnh|người khác nhìn|ấn tượng/i),
      d('environment', '陌生环境与适应', /môi trường|thích nghi|nơi xa|xa quê|xa nhà/i),
      d('encounters', '人际际遇', /gặp gỡ|quý nhân|cơ duyên|giao tiếp/i),
    ],
    forbidden: [],
    consult: ['命'],
  },
  交友: {
    palace: '交友',
    dimensions: [
      d('bonding', '结交与维系', /kết giao|kết bạn|duy trì|giữ (?:mối|quan hệ)/i),
      d('depth', '深交与泛交', /bạn thân|tri kỷ|quen biết|xã giao|thân thiết/i),
      d('trust', '互助与信任', /tin tưởng|giúp đỡ|hỗ trợ|tương trợ/i),
      d('role', '群体角色与关系演变', /vai trò|tập thể|nhóm|thay đổi|theo thời gian/i),
    ],
    forbidden: [
      { label: '断言背叛', pattern: /(?:sẽ|chắc chắn) bị (?:phản bội|lừa)/i },
    ],
    consult: ['命', '兄弟'],
  },
  官禄: {
    palace: '官禄',
    dimensions: [
      d('ambition', '志向与立身动力', /chí hướng|hoài bão|tham vọng|động lực|lập thân/i),
      d('competence', '专业能力', /năng lực|chuyên môn|sở trường|kỹ năng/i),
      d('role', '领导或服务', /lãnh đạo|dẫn dắt|phục vụ|vai trò/i),
      d('recognition', '社会认同与声誉', /danh tiếng|uy tín|được công nhận|địa vị|tiếng tăm/i),
      d('identity', '事业起伏与个人身份', /thăng trầm|bản sắc|con người nghề nghiệp|lâu dài|phát triển/i),
    ],
    forbidden: [],
    consult: ['命', '财帛'],
  },
  田宅: {
    palace: '田宅',
    dimensions: [
      d('home', '居所与家庭氛围', /nhà|nơi ở|không khí gia đình|tổ ấm/i),
      d('belonging', '归属感', /thuộc về|gắn bó|an cư|bình yên/i),
      d('moves', '迁动', /chuyển nhà|di dời|thay đổi chỗ ở|dời/i),
      d('legacy', '家业营建与代际传承', /gia nghiệp|tổ nghiệp|truyền lại|thế hệ|cơ nghiệp/i),
    ],
    forbidden: [],
    consult: ['子女', '财帛'],
  },
  福德: {
    palace: '福德',
    dimensions: [
      d('fortune', '传统福分与宗族根基', /phúc|phúc phần|tổ tiên|dòng họ|gốc rễ/i),
      d('peace', '内在安宁与情绪', /bình an|an yên|nội tâm|cảm xúc|tâm trạng/i),
      d('resilience', '逆境中的恢复', /phục hồi|vượt qua|nghịch cảnh/i),
      d('meaning', '精神取向与人生意义', /tinh thần|tâm linh|ý nghĩa|niềm tin|hướng thiện/i),
    ],
    forbidden: [
      { label: '断定业报或寿数', pattern: /nghiệp báo|(?:thọ|sống) (?:đến|tới) \d+|đoản thọ/i },
    ],
    consult: ['命', '财帛'],
  },
  父母: {
    palace: '父母',
    dimensions: [
      d('image', '双亲形象', /cha mẹ|bố mẹ|phụ mẫu|hình ảnh/i),
      d('bond', '亲子缘分与理解', /duyên|thấu hiểu|gắn bó|thân thiết|xa cách/i),
      d('protection', '庇护或独立', /che chở|bảo bọc|độc lập|tự lập/i),
      d('influence', '心理影响与关系变迁', /ảnh hưởng|thay đổi|theo thời gian|giai đoạn/i),
    ],
    forbidden: [],
    consult: ['命', '疾厄'],
  },
};

/** Generic/transactional advice markers, counted when the user did not ask what to do. */
export const ADVICE_PATTERN = /(?:bạn nên|nên (?:đầu tư|tiết kiệm|ký|chọn|tránh|hạn chế|cân nhắc)|hãy (?:đầu tư|tiết kiệm|lập kế hoạch|cân nhắc)|lời khuyên|quản lý rủi ro|kế hoạch tài chính)/giu;
export const ASKS_ADVICE = /nên|làm gì|lời khuyên|cần lưu ý|lưu ý gì|làm sao|cách nào|chọn ngày|có nên/i;
