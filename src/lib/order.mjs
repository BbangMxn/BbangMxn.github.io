// 글 순서와 번호 (사이트와 글 관리가 같이 씀)
// 제목이 "10.1 수집"처럼 번호로 시작하는 글이 폴더의 절반을 넘으면 그 번호 순서로, 아니면 작성일 순서로 놓음

/** "05.2.1 prankster-web" → { no: '05.2.1', parts: [5, 2, 1], rest: 'prankster-web' }. 번호가 없으면 null */
export function docNumber(title) {
  const m = /^(\d{1,2}(?:\.\d{1,2})*)\.?\s+(\S.*)$/.exec(String(title ?? '').trim());
  return m && { no: m[1], parts: m[1].split('.').map(Number), rest: m[2] };
}

/** 번호 비교: 04 < 04.1 < 04.2 < 05, 10.2 < 10.10 */
export function compareParts(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

/**
 * @template T
 * @param {T[]} items
 * @param {(item: T) => { title: string, date: string | number, id: number }} key
 * @returns {{ item: T, no: string, title: string, numbered: boolean, depth: number, chapter: boolean }[]}
 *   읽는 순서. title 은 번호를 뺀 제목, depth 는 위에 있는 상위 글의 수(04 아래 04.1 은 1), chapter 는 첫 번호가 바뀌는 자리
 */
export function inReadingOrder(items, key) {
  const rows = items.map((item) => { const k = key(item); return { item, k, doc: docNumber(k.title) }; })
    .sort((a, b) => (a.k.date < b.k.date ? -1 : a.k.date > b.k.date ? 1 : a.k.id - b.k.id));
  const count = rows.filter((r) => r.doc).length;
  const numbered = count >= 3 && count * 2 > rows.length;
  if (numbered) {
    // 번호가 없는 글은 바로 앞 날짜의 글을 따라감
    let last = [-1];
    for (const r of rows) r.parts = last = r.doc?.parts ?? last;
    rows.sort((a, b) => compareParts(a.parts, b.parts) || Number(!a.doc) - Number(!b.doc));
  }
  if (!numbered) return rows.map((r, i) => ({ item: r.item, no: '#' + String(i + 1).padStart(2, '0'), title: r.k.title, numbered, depth: 0, chapter: false }));
  const have = new Set(rows.filter((r) => r.doc).map((r) => r.parts.join('.')));
  return rows.map((r, i) => ({
    item: r.item, no: r.doc?.no ?? '', title: r.doc?.rest ?? r.k.title, numbered,
    depth: r.doc ? r.parts.filter((_, n) => n > 0 && have.has(r.parts.slice(0, n).join('.'))).length : 0,
    chapter: i > 0 && r.parts[0] !== rows[i - 1].parts[0]
  }));
}
