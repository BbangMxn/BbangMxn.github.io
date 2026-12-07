// 옵시디언 '라이브 미리보기' 방식: 커서가 없는 줄은 완성된 모양으로, 커서가 들어간 줄(또는 글자 묶음)만 마크다운 기호를 보여 줌
// 글 원본은 언제나 마크다운 그대로 (D1 body_md) — 화면 표시만 바꿈
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { EditorState, Range } from '@codemirror/state';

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

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }
  eq(o: ImageWidget) { return o.src === this.src && o.alt === this.alt; }
  toDOM() {
    const box = document.createElement('span');
    box.className = 'cm-lp-img';
    const img = document.createElement('img');
    img.src = this.src; img.alt = this.alt; img.loading = 'lazy'; img.draggable = false;
    img.onerror = () => { box.classList.add('broken'); box.textContent = `사진을 찾지 못함 · ${this.alt || this.src}`; };
    box.append(img);
    return box;
  }
  ignoreEvent() { return false; }
}

class TextWidget extends WidgetType {
  constructor(readonly text: string, readonly cls: string) { super(); }
  eq(o: TextWidget) { return o.text === this.text && o.cls === this.cls; }
  toDOM() { const s = document.createElement('span'); s.className = this.cls; s.textContent = this.text; return s; }
  ignoreEvent() { return false; }
}

class CheckWidget extends WidgetType {
  constructor(readonly checked: boolean) { super(); }
  eq(o: CheckWidget) { return o.checked === this.checked; }
  toDOM() {
    const s = document.createElement('span');
    s.className = 'cm-lp-task' + (this.checked ? ' on' : '');
    s.setAttribute('role', 'checkbox'); s.setAttribute('aria-checked', String(this.checked));
    s.setAttribute('aria-label', this.checked ? '완료 — 누르면 해제' : '할 일 — 누르면 완료');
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
const line = (cls: string) => Decoration.line({ class: cls });
const mark = (cls: string) => Decoration.mark({ class: cls });

function inCode(state: EditorState, pos: number) {
  for (let n: any = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === 'InlineCode' || n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'CodeText') return true;
  }
  return false;
}

function build(view: EditorView, opts: LivePreviewOptions): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const focused = view.hasFocus;
  // 커서(선택)가 닿은 곳은 기호를 그대로 보여 줌
  const touches = (from: number, to: number) => focused && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const lineTouch = (pos: number) => { const l = doc.lineAt(pos); return touches(l.from, l.to); };
  const hide = (from: number, to: number) => { if (to > from) out.push(hidden.range(from, to)); };
  const lineDeco = new Map<number, string[]>();
  const addLine = (pos: number, cls: string) => { const at = doc.lineAt(pos).from; (lineDeco.get(at) ?? lineDeco.set(at, []).get(at)!).push(cls); };
  const calloutHeads = new Set<number>();
  const wikis: [number, number][] = [];

  for (const { from, to } of view.visibleRanges) {
    // 1) [[글 링크]] · ![[사진]] — 마크다운 문법 밖이라 직접 찾음
    for (let pos = from; pos <= to;) {
      const l = doc.lineAt(pos);
      const re = /(!?)\[\[([^\[\]\n|#]+)(#[^\[\]\n|]*)?(\|[^\[\]\n]*)?\]\]/g;
      for (let m; (m = re.exec(l.text));) {
        const a = l.from + m.index, b = a + m[0].length;
        if (inCode(state, a)) continue;
        wikis.push([a, b]);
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
      pos = l.to + 1;
    }

    // 2) 마크다운 문법 나무
    syntaxTree(state).iterate({
      from, to,
      enter: (n) => {
        if (wikis.some(([a, b]) => n.from < b && n.to > a && !(n.from <= a && n.to >= b))) return false;   // 글 링크 안쪽은 건드리지 않음
        const name = n.name;
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) {
          addLine(n.from, `cm-lp-h cm-lp-h${h[1]}`);
          if (!lineTouch(n.from)) {
            const marks = n.node.getChildren('HeaderMark');
            if (marks[0]) hide(marks[0].from, Math.min(marks[0].to + 1, n.to));
            if (marks[1] && marks[1].from > marks[0].to) hide(marks[1].from - 1, marks[1].to);
          }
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
          case 'Link': {
            const url = n.node.getChild('URL');
            const marks = n.node.getChildren('LinkMark');
            if (!url || marks.length < 2) return;
            out.push(mark('cm-lp-link').range(marks[0].to, marks[1].from));
            if (!touches(n.from, n.to)) { hide(n.from, marks[0].to); hide(marks[1].from, n.to); }
            return false;
          }
          case 'Image': {
            const url = n.node.getChild('URL');
            const marks = n.node.getChildren('LinkMark');
            if (!url || lineTouch(n.from)) return false;
            const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : '';
            out.push(Decoration.replace({ widget: new ImageWidget(doc.sliceString(url.from, url.to), alt) }).range(n.from, n.to));
            return false;
          }
          case 'Blockquote': {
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
            if (calloutHeads.has(l.from) || lineTouch(n.from)) return;
            hide(n.from, doc.sliceString(n.to, n.to + 1) === ' ' ? n.to + 1 : n.to);
            return;
          }
          case 'ListMark': {
            const item = n.node.parent;
            const list = item?.parent;
            const task = item?.getChild('Task');
            if (lineTouch(n.from)) return;
            if (task) { hide(n.from, Math.min(n.to + 1, task.from)); return; }
            if (list?.name === 'BulletList') out.push(Decoration.replace({ widget: new TextWidget('•', 'cm-lp-bullet') }).range(n.from, n.to));
            else out.push(mark('cm-lp-olmark').range(n.from, n.to));
            return;
          }
          case 'TaskMarker': {
            const checked = /x/i.test(doc.sliceString(n.from, n.to));
            if (checked) addLine(n.from, 'cm-lp-done');
            if (!lineTouch(n.from)) out.push(Decoration.replace({ widget: new CheckWidget(checked) }).range(n.from, n.to));
            return;
          }
          case 'HorizontalRule': {
            if (!lineTouch(n.from)) out.push(Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to));
            return;
          }
          case 'FencedCode': {
            const a = doc.lineAt(n.from).number, b = doc.lineAt(n.to).number;
            for (let i = a; i <= b; i++) addLine(doc.line(i).from, 'cm-lp-codeblock' + (i === a ? ' first cm-lp-fence' : '') + (i === b ? ' last' : '') + (i === b && b > a && /^\s*(```|~~~)/.test(doc.line(i).text) ? ' cm-lp-fence' : ''));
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
  for (const [at, cls] of lineDeco) out.push(line(cls.join(' ')).range(at));
  return Decoration.set(out, true);
}

export function livePreview(opts: LivePreviewOptions) {
  return ViewPlugin.fromClass(class {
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
        const pos = view.posAtDOM(t);
        const text = view.state.sliceDoc(pos, pos + 3);
        if (!/^\[[ xX]\]$/.test(text)) return false;
        view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: /x/i.test(text[1]) ? ' ' : 'x' } });
        e.preventDefault();
        return true;
      }
    }
  });
}
