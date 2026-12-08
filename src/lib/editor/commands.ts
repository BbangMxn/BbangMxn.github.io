// 편집 명령 모음 — 단축키 · '/' 메뉴 · 선택 도구 · 손잡이 메뉴가 같이 씀
//   글자 감싸기, 블록 바꾸기(제목 · 목록 · 인용 …), 블록 찾기 · 옮기기 · 복제 · 지우기, 표 칸 이동
import { EditorSelection, type EditorState, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

export function inCode(state: EditorState, pos: number) {
  for (let n: any = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === 'InlineCode' || n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'CodeText') return true;
  }
  return false;
}

// ── 글자 감싸기 (Ctrl+B 등): 이미 감싸져 있으면 벗김
export function wrap(left: string, right = left) {
  return (view: EditorView) => {
    const { state } = view;
    view.dispatch(state.changeByRange((r) => {
      const outer = state.sliceDoc(r.from - left.length, r.to + right.length);
      if (outer.startsWith(left) && outer.endsWith(right) && r.from >= left.length) {
        return { changes: [{ from: r.from - left.length, to: r.from }, { from: r.to, to: r.to + right.length }], range: EditorSelection.range(r.from - left.length, r.to - left.length) };
      }
      return { changes: [{ from: r.from, insert: left }, { from: r.to, insert: right }], range: EditorSelection.range(r.from + left.length, r.to + left.length) };
    }));
    view.focus();
    return true;
  };
}
export function link(view: EditorView) {
  const r = view.state.selection.main;
  const text = view.state.sliceDoc(r.from, r.to);
  const insert = `[${text}](https://)`;
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: text ? { anchor: r.from + text.length + 3, head: r.from + insert.length - 1 } : { anchor: r.from + 1 } });
  view.focus();
  return true;
}

// ── 블록 바꾸기: 줄 앞 기호만 갈아 끼움
export type BlockKind = 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'todo' | 'quote' | 'callout' | 'code';
export const BLOCK_NAME: Record<BlockKind, string> = { text: '텍스트', h1: '제목 1', h2: '제목 2', h3: '제목 3', bullet: '글머리 목록', number: '번호 목록', todo: '할 일', quote: '인용', callout: '콜아웃', code: '코드 블록' };
const PREFIX = /^([ \t]*)((?:#{1,6}[ \t]+)|(?:[-*+][ \t]+\[[ xX]\][ \t]+)|(?:[-*+][ \t]+)|(?:\d+[.)][ \t]+)|(?:>[ \t]?(?:\[![\w-]+\][+-]?[ \t]*)?))?/;
const MARK: Record<Exclude<BlockKind, 'code' | 'number'>, string> = { text: '', h1: '# ', h2: '## ', h3: '### ', bullet: '- ', todo: '- [ ] ', quote: '> ', callout: '> [!note] ' };
const LISTY = new Set<BlockKind>(['bullet', 'number', 'todo']);

export function kindOfLine(text: string): BlockKind | 'other' {
  const p = PREFIX.exec(text)![2] ?? '';
  if (!p) return 'text';
  if (p[0] === '#') return (['h1', 'h2', 'h3'] as const)[p.trim().length - 1] ?? 'other';
  if (/\[[ xX]\]/.test(p)) return 'todo';
  if (/^[-*+]/.test(p)) return 'bullet';
  if (/^\d/.test(p)) return 'number';
  return p.includes('[!') ? 'callout' : 'quote';
}
/** 한 줄의 앞 기호를 kind 로 바꾸는 변경 (n: 번호 목록의 번호) */
export function prefixChange(state: EditorState, lineNo: number, kind: Exclude<BlockKind, 'code'>, n = 1) {
  const l = state.doc.line(lineNo);
  const m = PREFIX.exec(l.text)!;
  return { from: l.from, to: l.from + m[0].length, insert: (LISTY.has(kind) ? m[1] : '') + (kind === 'number' ? `${n}. ` : MARK[kind]) };
}
/** 선택한 줄(들)을 kind 로. 이미 그 모양이면 텍스트로 되돌림 */
export function turnInto(view: EditorView, kind: BlockKind, from = view.state.selection.main.from, to = view.state.selection.main.to) {
  const { state } = view;
  const a = state.doc.lineAt(from).number, b = state.doc.lineAt(to).number;
  if (kind === 'code') {
    const fa = state.doc.line(a).from, tb = state.doc.line(b).to;
    view.dispatch({ changes: { from: fa, to: tb, insert: '```\n' + state.sliceDoc(fa, tb) + '\n```' }, selection: { anchor: fa + 3 }, scrollIntoView: true });
    view.focus();
    return true;
  }
  const lines: number[] = [];
  for (let i = a; i <= b; i++) if (a === b || state.doc.line(i).text.trim()) lines.push(i);
  const k = lines.length && lines.every((i) => kindOfLine(state.doc.line(i).text) === kind) ? 'text' : kind;
  const cs = state.changes(lines.map((i, n) => prefixChange(state, i, k, n + 1)));
  view.dispatch({ changes: cs, selection: state.selection.map(cs, 1), scrollIntoView: true });
  view.focus();
  return true;
}

// ── 블록: 손잡이로 옮기고 · 복제하고 · 지우는 단위 (문단 · 목록 항목(안쪽 포함) · 인용 · 코드 · 표)
export type Block = { from: number; to: number; name: string };
export function blockAt(state: EditorState, pos: number): Block {
  const line = state.doc.lineAt(pos);
  const at = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);
  for (let n: any = syntaxTree(state).resolveInner(Math.min(at, line.to), 1); n && n.parent; n = n.parent) {
    if (n.name === 'ListItem' || n.parent.name === 'Document') {
      return { from: state.doc.lineAt(n.from).from, to: state.doc.lineAt(Math.max(n.from, n.to)).to, name: n.name };
    }
  }
  return { from: line.from, to: line.to, name: 'Line' };
}
const blank = (doc: Text, n: number) => n < 1 || n > doc.lines || !doc.line(n).text.trim();
function listLine(state: EditorState, n: number) {
  const l = state.doc.line(n);
  for (let x: any = syntaxTree(state).resolveInner(l.from + (/^\s*/.exec(l.text)?.[0].length ?? 0), 1); x; x = x.parent) if (x.name === 'ListItem') return true;
  return false;
}
/** 블록을 들어낼 때 같이 지울 줄 범위 — 위아래가 다 비어 있으면 빈 줄도 하나 (빈 줄이 두 겹으로 남지 않게) */
function cutLines(doc: Text, b: Block): [number, number] {
  let r1 = doc.lineAt(b.from).number, r2 = doc.lineAt(b.to).number;
  if (blank(doc, r1 - 1) && blank(doc, r2 + 1)) { if (r2 < doc.lines) r2++; else if (r1 > 1) r1--; }
  return [r1, r2];
}
/** 블록을 target 줄 앞으로 (target: 줄 시작 위치, 'end' 는 글 맨 끝). 옆 블록과 한 문단으로 붙지 않게 빈 줄을 맞춘다 */
export function moveBlock(view: EditorView, b: Block, target: number | 'end') {
  const { state } = view, { doc } = state;
  const at = target === 'end' ? doc.length : target;
  if (at >= b.from && at <= Math.min(doc.length, b.to + 1)) return false;   // 제자리
  const [r1, r2] = cutLines(doc, b);
  const tl = target === 'end' ? doc.lines + 1 : doc.lineAt(at).number;
  const s1 = Math.min(r1, tl), s2 = Math.max(r2, tl - 1);
  // 놓일 자리의 위 · 아래 이웃 줄 (들어내는 줄은 건너뜀)
  const cut = (n: number) => n >= r1 && n <= r2;
  const above = cut(tl - 1) ? r1 - 1 : tl - 1, below = cut(tl) ? r2 + 1 : tl;
  const item = b.name === 'ListItem';
  const gap = (n: number) => !blank(doc, n) && !(item && listLine(state, n));   // 목록 항목끼리는 붙여 둠
  const out: string[] = [];
  let end = 0;
  for (let n = s1; n <= s2 + 1; n++) {
    if (n === tl) {
      if (gap(above)) out.push('');
      out.push(doc.sliceString(b.from, b.to));
      end = out.join('\n').length;
      if (gap(below)) out.push('');
    }
    if (n <= s2 && !cut(n)) out.push(doc.line(n).text);
  }
  const from = doc.line(s1).from;
  view.dispatch({ changes: { from, to: doc.line(s2).to, insert: out.join('\n') }, selection: { anchor: from + end }, scrollIntoView: true, userEvent: 'move.block' });
  view.focus();
  return true;
}
export function duplicateBlock(view: EditorView, b: Block) {
  const text = view.state.sliceDoc(b.from, b.to);
  const sep = b.name === 'ListItem' ? '\n' : '\n\n';
  view.dispatch({ changes: { from: b.to, insert: sep + text }, selection: { anchor: b.to + sep.length + text.length }, scrollIntoView: true });
  view.focus();
}
export function deleteBlock(view: EditorView, b: Block) {
  const { doc } = view.state;
  const [r1, r2] = cutLines(doc, b);
  let from = doc.line(r1).from, to = doc.line(r2).to;
  if (to < doc.length) to++; else if (from > 0) from--;
  view.dispatch({ changes: { from, to }, selection: { anchor: Math.min(from, doc.length - (to - from)) }, scrollIntoView: true });
  view.focus();
}

// ── 표
export type Cell = { from: number; to: number; segFrom: number; segTo: number };
/** 표 한 줄의 칸들 (from~to: 칸 안 글자, segFrom~segTo: | 사이 전체) */
export function rowCells(text: string, base: number): Cell[] {
  const pipes: number[] = [];
  let code = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '`') code = !code;
    else if (c === '|' && !code) pipes.push(i);
  }
  const segs: [number, number][] = [];
  let start = 0;
  for (const p of pipes) { segs.push([start, p]); start = p + 1; }
  segs.push([start, text.length]);
  if (segs.length > 1 && !text.slice(...segs[0]).trim()) segs.shift();                    // 맨 앞 |
  if (segs.length > 1 && !text.slice(...segs[segs.length - 1]).trim()) segs.pop();        // 맨 뒤 |
  return segs.map(([a, b]) => {
    const s = text.slice(a, b);
    if (!s.trim()) { const at = base + a + Math.min(1, s.length); return { from: at, to: at, segFrom: base + a, segTo: base + b }; }
    return { from: base + a + (s.length - s.trimStart().length), to: base + b - (s.length - s.trimEnd().length), segFrom: base + a, segTo: base + b };
  });
}
/** pos 가 들어 있는 표의 첫 줄 · 끝 줄 번호 */
export function tableAt(state: EditorState, pos: number) {
  for (const side of [1, -1] as const) {
    for (let n: any = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
      if (n.name === 'Table') return { first: state.doc.lineAt(n.from).number, last: state.doc.lineAt(n.to).number };
    }
  }
  return null;
}
const selectCell = (view: EditorView, c: Cell) => { view.dispatch({ selection: EditorSelection.range(c.from, c.to), scrollIntoView: true }); view.focus(); return true; };
const emptyRow = (cols: number) => '|' + '  |'.repeat(Math.max(1, cols));
/** 표 맨 아래에 빈 줄을 넣고 col 번째 칸으로 */
export function addTableRow(view: EditorView, t: { first: number; last: number }, col = 0) {
  const { doc } = view.state;
  const last = doc.line(t.last);
  const cols = rowCells(doc.line(t.first).text, 0).length;
  const indent = /^\s*/.exec(last.text)![0];
  view.dispatch({ changes: { from: last.to, insert: '\n' + indent + emptyRow(cols) } });
  const row = view.state.doc.line(t.last + 1);
  const cells = rowCells(row.text, row.from);
  return selectCell(view, cells[Math.min(col, cells.length - 1)]);
}
/** 표 오른쪽에 빈 열을 넣고 그 제목 칸으로 */
export function addTableCol(view: EditorView, t: { first: number; last: number }) {
  const { doc } = view.state;
  const changes = [];
  for (let i = t.first; i <= t.last; i++) {
    const l = doc.line(i);
    const end = l.from + l.text.trimEnd().length;
    const cell = i === t.first + 1 ? ' --- ' : '  ';
    changes.push({ from: end, insert: l.text.trimEnd().endsWith('|') ? cell + '|' : ' |' + cell + '|' });
  }
  view.dispatch({ changes });
  const head = view.state.doc.line(t.first);
  const cells = rowCells(head.text, head.from);
  return selectCell(view, cells[cells.length - 1]);
}
/** Tab · Shift+Tab: 다음 · 이전 칸 (마지막 칸에서 Tab 은 새 줄) */
export function tableMove(dir: 1 | -1) {
  return (view: EditorView) => {
    const { state } = view;
    const head = state.selection.main.head;
    const t = tableAt(state, head);
    if (!t) return false;
    const l = state.doc.lineAt(head);
    const cells = rowCells(l.text, l.from);
    let i = cells.findIndex((c) => head <= c.segTo);
    if (i < 0) i = cells.length - 1;
    if (l.number !== t.first + 1 && cells[i + dir]) return selectCell(view, cells[i + dir]);
    let row = l.number + dir;
    if (row === t.first + 1) row += dir;   // 구분 줄(---)은 건너뜀
    if (row < t.first) return true;
    if (row > t.last) return addTableRow(view, t, 0);
    const next = state.doc.line(row);
    const nc = rowCells(next.text, next.from);
    return selectCell(view, dir > 0 ? nc[0] : nc[nc.length - 1]);
  };
}
/** Enter: 같은 열의 아래 칸으로. 마지막 줄이 비어 있으면 그 줄을 지우고 표 밖으로 */
export function tableEnter(view: EditorView) {
  const { state } = view;
  const head = state.selection.main.head;
  const t = tableAt(state, head);
  if (!t) return false;
  const l = state.doc.lineAt(head);
  const cells = rowCells(l.text, l.from);
  const i = Math.max(0, cells.findIndex((c) => head <= c.segTo));
  if (l.number === t.last && l.number > t.first + 1 && cells.every((c) => c.from === c.to)) {
    // 빈 줄을 하나 두고 나감 — 바로 붙여 쓰면 그 줄까지 표로 읽힌다
    const nextBlank = l.number < state.doc.lines && !state.doc.line(l.number + 1).text.trim();
    view.dispatch({ changes: { from: l.from, to: l.to, insert: nextBlank ? '' : '\n' }, selection: { anchor: l.from + 1 }, scrollIntoView: true });
    return true;
  }
  let row = l.number + 1;
  if (row === t.first + 1) row++;
  if (row > t.last) return addTableRow(view, t, i);
  const next = state.doc.line(row);
  const nc = rowCells(next.text, next.from);
  return selectCell(view, nc[Math.min(i, nc.length - 1)]);
}

// ── 링크: pos 에 있는 링크 ([[글]] · [글자](주소) · <주소> · 맨 주소)
export type LinkAt = { from: number; to: number; url?: string; wiki?: string };
export function linkAt(state: EditorState, pos: number): LinkAt | null {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(/(!?)\[\[([^\[\]\n|#]+)(#[^\[\]\n|]*)?(\|[^\[\]\n]*)?\]\]/g)) {
    const a = line.from + m.index!, b = a + m[0].length;
    if (pos >= a && pos <= b) return m[1] || inCode(state, a) ? null : { from: a, to: b, wiki: m[2].trim() };
  }
  for (const side of [1, -1] as const) {
    for (let n: any = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
      if (n.name === 'Image') return null;
      if (n.name === 'Link' || n.name === 'Autolink') {
        const u = n.getChild('URL');
        return u ? { from: n.from, to: n.to, url: state.sliceDoc(u.from, u.to) } : null;
      }
      if (n.name === 'URL' && n.parent?.name !== 'LinkReference') {
        if (n.parent && /^(Link|Autolink|Image)$/.test(n.parent.name)) continue;
        return { from: n.from, to: n.to, url: state.sliceDoc(n.from, n.to) };
      }
    }
  }
  return null;
}
