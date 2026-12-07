// 경력 기간 계산: '2025-04' 같은 년-월 값으로 기간 · 년차를 만든다
// 기준 시점은 지금 — 화면에서도 페이지를 열 때 다시 계산함
export type YM = { y: number; m: number };
type L = 'ko' | 'ja';

export function parseYM(v?: string | Date | null): YM | null {
  if (!v) return null;
  if (v instanceof Date) return { y: v.getFullYear(), m: v.getMonth() + 1 };
  const m = /^(\d{4})[-.](\d{1,2})/.exec(String(v).trim());
  return m ? { y: Number(m[1]), m: Number(m[2]) } : null;
}

const now = (): YM => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1 }; };
const months = (a: YM, b: YM) => (b.y - a.y) * 12 + (b.m - a.m) + 1;   // 시작 달 포함

export const fmtYM = (v: YM) => `${v.y}.${String(v.m).padStart(2, '0')}`;
export const ymKey = (v: YM) => `${v.y}-${String(v.m).padStart(2, '0')}`;

/** 기간 길이: "1년 9개월" / "1年9ヶ月" */
export function durationLabel(from: YM, to?: YM | null, lang: L = 'ko') {
  const n = Math.max(1, months(from, to ?? now()));
  const y = Math.floor(n / 12), m = n % 12;
  return lang === 'ja'
    ? `${y ? `${y}年` : ''}${m ? `${m}ヶ月` : ''}`
    : [y ? `${y}년` : '', m ? `${m}개월` : ''].filter(Boolean).join(' ');
}

/** 년차: 시작 달부터 12개월마다 1 증가 (첫해 = 1년차) */
export function yearOfCareer(from: YM, to?: YM | null) {
  return Math.floor((Math.max(1, months(from, to ?? now())) - 1) / 12) + 1;
}

/** 프로필 '경력' 값: "2년차 · 2025.04부터" / "2年目 · 2025.04から" */
export const careerFactLabel = (from: YM, lang: L = 'ko') =>
  lang === 'ja' ? `${yearOfCareer(from)}年目 · ${fmtYM(from)}から` : `${yearOfCareer(from)}년차 · ${fmtYM(from)}부터`;

/** 표시용: { range: "2025.04 — 현재", length: "1년 9개월", current } */
export function periodLabel(from?: string | null, to?: string | null, lang: L = 'ko') {
  const a = parseYM(from);
  if (!a) return null;
  const b = parseYM(to);
  return { range: `${fmtYM(a)} — ${b ? fmtYM(b) : lang === 'ja' ? '現在' : '현재'}`, length: durationLabel(a, b, lang), current: !b };
}
