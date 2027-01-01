// 누가 무엇을 볼 수 있나 — 계산만 (시험: test/access.test.mjs)

/** 로그인한 뒤 돌아갈 곳: 이 사이트 안의 주소만. 다른 사이트나 로그인 주소면 글 관리로 */
export function safeNext(next) {
  if (!next || !next.startsWith('/')) return '/studio/';
  let u;
  try { u = new URL(next, 'https://here.invalid'); } catch { return '/studio/'; }
  if (u.origin !== 'https://here.invalid' || u.pathname.startsWith('//') || /^\/(auth|api|media)(\/|$)/.test(u.pathname)) return '/studio/';
  return u.pathname + u.search;
}

/** 본문에 적힐 수 있는 사진 주소: 인코딩한 것과 안 한 것 */
export function mediaUrls(key) {
  return [...new Set([`/media/${key.split('/').map(encodeURIComponent).join('/')}`, `/media/${key}`])];
}

/** 프로필 사진은 늘 공개. 나머지는 공개된 곳에서 쓸 때만 누구나 봄 */
export const isGuardedMedia = (key) => !key.startsWith('profile/');
