// 옵시디언 '라이브 미리보기' 방식: 커서가 없는 줄은 완성된 모양으로, 커서가 들어간 줄(또는 글자 묶음)만 마크다운 기호를 보여 줌
// 글 원본은 언제나 마크다운 그대로 (D1 body_md) — 화면 표시만 바꿈
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import { inCode, rowCells, addTableRow, addTableCol } from './commands';

export type LivePreviewOptions = {
  /** ![[파일]] 의 파일 이름 → 주소 */
  mediaUrl: (name: string) => string;
};

const IMG = /\.(png|jpe?g|webp|gif|svg|avif)$/i;
const CALLOUT = /^(\s*>\s?)\[!([\w-]+)\]([+-]?)[ \t]?/;
const CALLOUT_NAME: Record<string, string> = {
  note: '메모', info: '정보', tip: '팁', hint: '팁', important: '중요', success: '완료', check: '완료', done: '완료',
  question: '질문', help: '질문', faq: '질문', warning: '주의', caution: '주의', attention: '주의', failure: '실패', fail: '실패',
  danger: '위험', error: '오류', bug: '버그', example: '예시', quote: '인용', cite: '인용', abstract: '요약', summary: '요약', tldr: '요약', todo: '할 일'
};
export const calloutTone = (type: string) =>
  ({ warning: 'warn', caution: 'warn', attention: 'warn', danger: 'bad', error: 'bad', failure: 'bad', fail: 'bad', bug: 'bad', success: 'ok', check: 'ok', done: 'ok', tip: 'ok', hint: 'ok' } as Record<string, string>)[type] ?? 'info';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }
  eq(o: ImageWidget) { return o.src === this.src && o.alt === this.alt; }
  toDOM(view: EditorView) {
    const box = document.createElement('span');
    box.className = 'cm-lp-img';
    const img = document.createElement('img');
    img.src = this.src; img.alt = this.alt; img.loading = 'lazy'; img.draggable = false;
    // 사진이 늦게 뜨면 줄 높이가 바뀜 → 편집기가 높이를 다시 재야 클릭 · 커서 위치가 맞음
    img.onload = () => view.requestMeasure();
    img.onerror = () => { box.classList.add('broken'); box.textContent = `사진을 찾지 못함 · ${this.alt || this.src}`; view.requestMeasure(); };
    box.append(img);
    return box;
  }
  get estimatedHeight() { return 240; }
  ignoreEvent() { return false; }
}

class TextWidget extends WidgetType {
  constructor(readonly text: string, readonly cls: string) { super(); }
  eq(o: TextWidget) { return o.text === this.text && o.cls === this.cls; }
  toDOM() { const s = document.createElement('span'); s.className = this.cls; s.textContent = this.text; return s; }
  ignoreEvent() { return false; }
}

/** 목록 앞부분(들여쓰기 + 기호) — 폭을 정해 두고, 줄이 넘어가면 둘째 줄이 글 시작에 맞춰 들어감 */
class ListMarkWidget extends WidgetType {
  constructor(readonly kind: 'bullet' | 'ordered' | 'task', readonly text: string, readonly checked: boolean, readonly indent: number, readonly width: number) { super(); }
  eq(o: ListMarkWidget) { return o.kind === this.kind && o.text === this.text && o.checked === this.checked && o.indent === this.indent && o.width === this.width; }
  toDOM() {
    const s = document.createElement('span');
    s.className = 'cm-lp-lm';
    s.style.width = `${this.width}em`;
    s.style.paddingLeft = `${this.indent}em`;
    const m = document.createElement('span');
    if (this.kind === 'task') {
      m.className = 'cm-lp-task' + (this.checked ? ' on' : '');
      m.setAttribute('role', 'checkbox'); m.setAttribute('aria-checked', String(this.checked));
      m.setAttribute('aria-label', this.checked ? '완료 — 누르면 해제' : '할 일 — 누르면 완료');
    } else if (this.kind === 'bullet') {
      m.className = 'cm-lp-bullet'; m.textContent = '•';
    } else {
      m.className = 'cm-lp-olmark'; m.textContent = this.text;
    }
    s.append(m);
    return s;
  }
  ignoreEvent() { return false; }
}

class RuleWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-lp-hr'; return s; }
  ignoreEvent() { return false; }
}

const hidden = Decoration.replace({});
const mark = (cls: string) => Decoration.mark({ class: cls });

function build(view: EditorView, opts: LivePreviewOptions): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const focused = view.hasFocus;
  // 커서(선택)가 닿은 곳은 기호를 그대로 보여 줌
  const touches = (from: number, to: number) => focused && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const lineTouch = (pos: number) => { const l = doc.lineAt(pos); return touches(l.from, l.to); };
  const hide = (from: number, to: number) => { if (to > from) out.push(hidden.range(from, to)); };
  const lineDeco = new Map<number, { cls: string[]; style: string[] }>();
  const lineOf = (pos: number) => { const at = doc.lineAt(pos).from; let d = lineDeco.get(at); if (!d) lineDeco.set(at, (d = { cls: [], style: [] })); return d; };
  const addLine = (pos: number, cls: string) => lineOf(pos).cls.push(cls);
  const addStyle = (pos: number, style: string) => lineOf(pos).style.push(style);
  const calloutHeads = new Set<number>();
  const quoteDepth = new Map<number, number>();
  const skip: [number, number][] = [];   // [[글 링크]] 처럼 직접 처리한 곳 — 문법 나무가 건드리지 않게

  for (const { from, to } of view.visibleRanges) {
    // 1) 옵시디언 문법 — 마크다운 문법 밖이라 직접 찾음: [[글 링크]] · ![[사진]] · ==형광펜== · %%주석%%
    for (let pos = from; pos <= to;) {
      const l = doc.lineAt(pos);
      // 대부분의 줄에는 이 문법이 없다 — 글자가 있을 때만 정규식을 돌림
      const hasWiki = l.text.includes('[['), hasComment = l.text.includes('%%'), hasHl = l.text.includes('==');
      if (!hasWiki && !hasComment && !hasHl) { pos = l.to + 1; continue; }
      const re = /(!?)\[\[([^\[\]\n|#]+)(#[^\[\]\n|]*)?(\|[^\[\]\n]*)?\]\]/g;
      for (let m; hasWiki && (m = re.exec(l.text));) {
        const a = l.from + m.index, b = a + m[0].length;
        if (inCode(state, a)) continue;
        skip.push([a, b]);
        const [, bang, target, hash = '', alias = ''] = m;
        if (bang && IMG.test(target.trim())) {
          if (!lineTouch(a)) out.push(Decoration.replace({ widget: new ImageWidget(opts.mediaUrl(target.trim()), target.trim()) }).range(a, b));
          continue;
        }
        out.push(mark('cm-lp-wikilink').range(a + bang.length + 2, b - 2));
        if (!touches(a, b)) {
          hide(a, a + bang.length + 2 + (alias ? target.length + hash.length + 1 : 0));
          hide(b - 2, b);
        }
      }
      const outside = (a: number, b: number) => !inCode(state, a) && !skip.some(([x, y]) => a < y && b > x);
      if (hasComment) for (const m of l.text.matchAll(/%%.*?%%/g)) {
        const a = l.from + m.index!, b = a + m[0].length;
        if (outside(a, b)) out.push(mark('cm-lp-comment').range(a, b));
      }
      if (hasHl) for (const m of l.text.matchAll(/==(?=\S)(.*?\S)==(?!=)/g)) {
        const a = l.from + m.index!, b = a + m[0].length;
        if (!outside(a, b)) continue;
        out.push(mark('cm-lp-hl').range(a + 2, b - 2));
        if (!touches(a, b)) { hide(a, a + 2); hide(b - 2, b); }
      }
      pos = l.to + 1;
    }

    // 2) 마크다운 문법 나무
    syntaxTree(state).iterate({
      from, to,
      enter: (n) => {
        if (skip.length && skip.some(([a, b]) => n.from < b && n.to > a && !(n.from <= a && n.to >= b))) return false;   // 글 링크 안쪽은 건드리지 않음
        const name = n.name;
        if (name.startsWith('ATXHeading')) {
          addLine(n.from, `cm-lp-h cm-lp-h${name.slice(-1)}`);
          if (!lineTouch(n.from)) {
            const marks = n.node.getChildren('HeaderMark');
            if (marks[0]) hide(marks[0].from, Math.min(marks[0].to + 1, n.to));
            if (marks[1] && marks[1].from > marks[0].to) hide(marks[1].from - 1, marks[1].to);
          }
          return;
        }
        // 밑줄 제목 (제목\n=== · 제목\n---)
        if (name.startsWith('SetextHeading')) {
          const lv = name.slice(-1);
          const underline = n.node.getChild('HeaderMark');
          const last = underline ? doc.lineAt(underline.from).number - 1 : doc.lineAt(n.to).number;
          for (let i = doc.lineAt(n.from).number; i <= last; i++) addLine(doc.line(i).from, `cm-lp-h cm-lp-h${lv}`);
          if (underline && !lineTouch(underline.from)) { addLine(underline.from, 'cm-lp-setext'); hide(underline.from, underline.to); }
          return;
        }
        switch (name) {
          case 'Emphasis': case 'StrongEmphasis': case 'Strikethrough': case 'InlineCode': {
            out.push(mark({ Emphasis: 'cm-lp-em', StrongEmphasis: 'cm-lp-strong', Strikethrough: 'cm-lp-strike', InlineCode: 'cm-lp-code' }[name]!).range(n.from, n.to));
            if (!touches(n.from, n.to)) {
              const c = n.node.cursor();
              if (c.firstChild()) do { if (/Mark$/.test(c.name)) hide(c.from, c.to); } while (c.nextSibling());
            }
            return;
          }
          case 'Escape': {   // \*  → *
            if (!touches(n.from, n.to)) hide(n.from, n.from + 1);
            return;
          }
          case 'HardBreak': {   // 줄 끝 \ 로 줄바꿈
            if (doc.sliceString(n.from, n.from + 1) === '\\' && !touches(n.from, n.from + 1)) hide(n.from, n.from + 1);
            return;
          }
          case 'Link': {
            // [글자](주소) · [글자][참조]  — 그냥 [글자] 는 링크가 아니므로 그대로 둠
            const marks = n.node.getChildren('LinkMark');
            if (marks.length < 2 || !(n.node.getChild('URL') || n.node.getChild('LinkLabel'))) return false;
            out.push(mark('cm-lp-link').range(marks[0].to, marks[1].from));
            if (!touches(n.from, n.to)) { hide(n.from, marks[0].to); hide(marks[1].from, n.to); }
            return false;
          }
          case 'Autolink': {   // <https://…>
            const url = n.node.getChild('URL');
            const marks = n.node.getChildren('LinkMark');
            if (url) out.push(mark('cm-lp-link').range(url.from, url.to));
            if (marks.length >= 2 && !touches(n.from, n.to)) { hide(marks[0].from, marks[0].to); hide(marks[1].from, marks[1].to); }
            return false;
          }
          case 'URL': {   // 맨 주소 https://…
            out.push(mark('cm-lp-link').range(n.from, n.to));
            return;
          }
          case 'LinkReference': {   // [참조]: 주소 — 사이트에는 안 보이는 줄
            addLine(n.from, 'cm-lp-def');
            return false;
          }
          case 'Image': {
            const url = n.node.getChild('URL');
            const marks = n.node.getChildren('LinkMark');
            if (!url || lineTouch(n.from) || doc.lineAt(n.from).number !== doc.lineAt(n.to).number) return false;
            const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : '';
            out.push(Decoration.replace({ widget: new ImageWidget(doc.sliceString(url.from, url.to), alt) }).range(n.from, n.to));
            return false;
          }
          case 'Blockquote': {
            // 겹친 인용은 바깥 인용이 줄 모양을 정함 (깊이는 QuoteMark 개수로)
            for (let p = n.node.parent; p; p = p.parent) if (p.name === 'Blockquote') return;
            const first = doc.lineAt(n.from);
            const m = CALLOUT.exec(first.text);
            const last = doc.lineAt(n.to).number;
            for (let i = first.number; i <= last; i++) {
              const l = doc.line(i);
              const cls = m ? `cm-lp-callout tone-${calloutTone(m[2].toLowerCase())}` : 'cm-lp-quote';
              addLine(l.from, cls + (i === first.number ? ' first' : '') + (i === last ? ' last' : ''));
            }
            if (m) {
              calloutHeads.add(first.from);
              addLine(first.from, 'cm-lp-callout-head');
              if (!lineTouch(first.from)) {
                const type = m[2].toLowerCase();
                const titled = first.text.slice(m[0].length).trim().length > 0;
                out.push(Decoration.replace({ widget: new TextWidget(CALLOUT_NAME[type] ?? m[2], 'cm-lp-callout-label' + (titled ? '' : ' alone')) }).range(first.from, first.from + m[0].length));
              }
            }
            return;
          }
          case 'QuoteMark': {
            const l = doc.lineAt(n.from);
            quoteDepth.set(l.from, (quoteDepth.get(l.from) ?? 0) + 1);
            if (calloutHeads.has(l.from) || lineTouch(n.from)) return;
            hide(n.from, doc.sliceString(n.to, n.to + 1) === ' ' ? n.to + 1 : n.to);
            return;
          }
          case 'ListMark': {
            const item = n.node.parent;
            if (!item) return;
            const l = doc.lineAt(n.from);
            // 줄 앞이 들여쓰기뿐일 때만 (인용 안의 목록 등은 기호만 바꿈)
            const atStart = /^\s*$/.test(doc.sliceString(l.from, n.from));
            const start = atStart ? l.from : n.from;
            const after = (p: number) => { let q = p; while (q < l.to && q - p < 4 && /[ \t]/.test(doc.sliceString(q, q + 1))) q++; return q; };
            let content = after(n.to);
            const tm = item.getChild('Task')?.getChild('TaskMarker');
            const isTask = !!tm && tm.from === content;
            if (isTask) content = after(tm!.to);
            const kind = isTask ? 'task' : item.parent?.name === 'OrderedList' ? 'ordered' : 'bullet';
            const text = doc.sliceString(n.from, n.to);
            // 커서가 기호 위에 있을 때만 원래 글자를 보여 줌 (글 쪽에 있으면 기호 모양 유지 → 줄이 흔들리지 않음)
            const reveal = focused && state.selection.ranges.some((r) => (r.empty ? r.from >= start && r.from < content : r.from < content && r.to > start));
            if (reveal) return;
            let level = 0;
            for (let p: any = item; p; p = p.parent) if (p.name === 'ListItem') level++;
            const indent = atStart ? (level - 1) * 1.6 : 0;
            const markW = kind === 'task' ? 1.5 : kind === 'bullet' ? 1.2 : Math.max(1.5, 0.55 * text.length + 0.45);
            const width = +(indent + markW).toFixed(2);
            out.push(Decoration.replace({ widget: new ListMarkWidget(kind, text, isTask && /x/i.test(doc.sliceString(tm!.from, tm!.to)), indent, width) }).range(start, content));
            if (atStart) addStyle(l.from, `padding-left:${width}em;text-indent:-${width}em`);
            return;
          }
          case 'TaskMarker': {
            if (/x/i.test(doc.sliceString(n.from, n.to))) addLine(n.from, 'cm-lp-done');
            return;
          }
          case 'HorizontalRule': {
            if (!lineTouch(n.from)) out.push(Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to));
            return;
          }
          case 'FencedCode': case 'CodeBlock': {
            const a = doc.lineAt(n.from).number, b = doc.lineAt(n.to).number;
            const fenced = name === 'FencedCode';
            for (let i = a; i <= b; i++) addLine(doc.line(i).from, 'cm-lp-codeblock' + (i === a ? ' first' : '') + (i === a && fenced ? ' cm-lp-fence' : '') + (i === b ? ' last' : '') + (fenced && i === b && b > a && /^\s*(```|~~~)/.test(doc.line(i).text) ? ' cm-lp-fence' : ''));
            return;
          }
          case 'Table': {
            const a = doc.lineAt(n.from).number, b = doc.lineAt(n.to).number;
            for (let i = a; i <= b; i++) addLine(doc.line(i).from, 'cm-lp-table');
            return false;
          }
        }
      }
    });
  }
  // 커서가 있는 빈 줄: '/' 안내 (줄에 class 만 붙임 — 글자를 넣지 않아 한글 입력을 건드리지 않음)
  const cur = state.selection.main;
  if (focused && cur.empty && doc.length) {
    const l = doc.lineAt(cur.head);
    if (!l.length && !inCode(state, l.from)) addLine(l.from, 'cm-lp-emptyhint');
  }
  for (const [at, depth] of quoteDepth) {
    const d = lineDeco.get(at);
    if (d?.cls.some((c) => c.startsWith('cm-lp-quote'))) d.style.push(`--qd:${depth}`);
  }
  for (const [at, d] of lineDeco) {
    const attrs: Record<string, string> = {};
    if (d.cls.length) attrs.class = d.cls.join(' ');
    if (d.style.length) attrs.style = d.style.join(';');
    out.push(Decoration.line({ attributes: attrs }).range(at));
  }
  return Decoration.set(out, true);
}

// ── 표: 커서가 표 밖에 있으면 사이트처럼 칸으로 그림 (여러 줄을 바꾸므로 StateField 로)
const splitRow = (line: string) => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim());
};
const cellHtml = (s: string) => esc(s.replace(/\\\|/g, '|'))
  .replace(/`([^`]+)`/g, '<code class="cm-lp-code">$1</code>')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*\w])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>')
  .replace(/~~(.+?)~~/g, '<s>$1</s>')
  .replace(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, t, a) => `<span class="cm-lp-wikilink">${a ?? t}</span>`)
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '<span class="cm-lp-link">$1</span>');

class TableWidget extends WidgetType {
  constructor(readonly src: string) { super(); }
  eq(o: TableWidget) { return o.src === this.src; }
  toDOM(view: EditorView) {
    const lines = this.src.split('\n');
    const head = splitRow(lines[0]);
    const aligns = splitRow(lines[1] ?? '').map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : ''));
    // data-r: 표 안에서 몇 번째 줄인지 (0 제목, 2부터 내용), data-c: 몇 번째 칸
    const cell = (tag: string, c: string, r: number, i: number) => `<${tag} data-r="${r}" data-c="${i}"${aligns[i] ? ` style="text-align:${aligns[i]}"` : ''}>${cellHtml(c) || '&nbsp;'}</${tag}>`;
    const wrap = document.createElement('div');
    wrap.className = 'cm-lp-tablew';
    wrap.innerHTML = `<table><thead><tr>${head.map((c, i) => cell('th', c, 0, i)).join('')}</tr></thead><tbody>${lines.slice(2).map((l, r) => `<tr>${head.map((_, i) => cell('td', splitRow(l)[i] ?? '', r + 2, i)).join('')}</tr>`).join('')}</tbody></table>`
      + '<button type="button" class="cm-lp-tadd col" data-add="col" title="열 추가" aria-label="열 추가">＋</button><button type="button" class="cm-lp-tadd row" data-add="row" title="행 추가" aria-label="행 추가">＋</button>';
    // 칸을 누르면 그 칸에 커서, ＋ 는 행 · 열 추가 (편집기 기본 클릭 처리는 끔 → ignoreEvent)
    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const el = e.target as HTMLElement;
      const from = view.posAtDOM(wrap);
      const first = view.state.doc.lineAt(from).number;
      const t = { first, last: first + lines.length - 1 };
      const add = el.closest<HTMLElement>('[data-add]')?.dataset.add;
      if (add === 'row') { addTableRow(view, t); return; }
      if (add === 'col') { addTableCol(view, t); return; }
      const td = el.closest<HTMLElement>('[data-r]');
      const line = view.state.doc.line(first + Number(td?.dataset.r ?? 0));
      const cells = rowCells(line.text, line.from);
      const c = cells[Math.min(Number(td?.dataset.c ?? 0), cells.length - 1)];
      view.dispatch({ selection: { anchor: c ? c.to : line.to }, scrollIntoView: true });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() { return true; }
}

const NO_TABLE_INSIDE = new Set(['Paragraph', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'Blockquote', 'BulletList', 'OrderedList', 'LinkReference']);
type Tables = { ranges: [number, number][]; open: string; deco: DecorationSet };
/** 글 안의 표 범위 (줄 단위) */
function tableRanges(state: EditorState) {
  const ranges: [number, number][] = [];
  syntaxTree(state).iterate({
    enter: (n) => {
      if (n.name !== 'Table') return !NO_TABLE_INSIDE.has(n.name) && !n.name.includes('Heading');
      ranges.push([state.doc.lineAt(n.from).from, state.doc.lineAt(n.to).to]);
      return false;
    }
  });
  return ranges;
}
/** 커서 · 선택이 걸친 표 (그 표는 원문으로 보여 줌) */
const openTables = (state: EditorState, ranges: [number, number][]) =>
  ranges.map(([from, to], i) => (state.selection.ranges.some((r) => r.from <= to && r.to >= from) ? i : -1)).filter((i) => i >= 0).join();
function drawTables(state: EditorState, ranges: [number, number][], open: string): Tables {
  const skip = new Set(open ? open.split(',').map(Number) : []);
  const deco = Decoration.set(ranges.flatMap(([from, to], i) => (skip.has(i) ? [] : [Decoration.replace({ widget: new TableWidget(state.doc.sliceString(from, to)), block: true }).range(from, to)])));
  return { ranges, open, deco };
}
const tables = StateField.define<Tables>({
  create: (state) => { const ranges = tableRanges(state); return drawTables(state, ranges, openTables(state, ranges)); },
  update(v, tr) {
    if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      const ranges = tableRanges(tr.state);
      return drawTables(tr.state, ranges, openTables(tr.state, ranges));
    }
    if (!tr.selection || !v.ranges.length) return v;
    const open = openTables(tr.state, v.ranges);
    return open === v.open ? v : drawTables(tr.state, v.ranges, open);
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco)
});

export function livePreview(opts: LivePreviewOptions) {
  const plugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = build(view, opts); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = build(u.view, opts);
    }
  }, {
    decorations: (v) => v.decorations,
    eventHandlers: {
      // 체크박스 누르면 [ ] ↔ [x]
      mousedown(e, view) {
        const t = e.target as HTMLElement;
        if (!t.classList?.contains('cm-lp-task')) return false;
        const l = view.state.doc.lineAt(view.posAtDOM(t));
        const m = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(l.text);
        if (!m) return false;
        const at = l.from + m[1].length + 1;
        view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' } });
        e.preventDefault();
        return true;
      }
    }
  });
  return [plugin, tables];
}
