// 주소용 이름: 한글은 그대로, 공백은 -, 주소에 쓰기 곤란한 기호는 제거
export function slugify(name) {
  return String(name)
    .normalize('NFC')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/[?#%&/\\:*"<>|]+/g, '')
    .replace(/-+/g, '-')
    .toLowerCase();
}
