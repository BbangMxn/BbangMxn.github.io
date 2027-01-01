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
 * @returns {{ item: T, no: string, title: string, numbered: boolean }[]} 읽는 순서. title 은 번호를 뺀 제목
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
  return rows.map((r, i) => numbered && r.doc
    ? { item: r.item, no: r.doc.no, title: r.doc.rest, numbered }
    : { item: r.item, no: numbered ? '' : '#' + String(i + 1).padStart(2, '0'), title: r.k.title, numbered });
}
