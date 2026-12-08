// 노션처럼 쓰는 상호작용
//   · 글자를 고르면 뜨는 서식 도구 (굵게 · 기울임 · 취소선 · 코드 · 형광펜 · 링크 · 블록 바꾸기)
//   · 링크 위에 마우스 → 주소 · 열기 / Ctrl(⌘)+클릭으로 열기
//   · 입력 보조: 고른 글자에 * ` ~ = [ ( 를 치면 감싸기, [] + 스페이스 → 할 일, ``` + Enter → 코드 블록 닫기
//   · 표: Tab · Shift+Tab 으로 칸 이동, Enter 로 아래 칸
//   · 블록 단축키: Ctrl+Alt+1~3 제목, Ctrl+Alt+0 텍스트, Ctrl+Shift+7 · 8 · 9 번호 · 글머리 · 할 일
import { Prec, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, hoverTooltip, keymap, type ViewUpdate } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { completionStatus } from '@codemirror/autocomplete';
import { wrap, link, turnInto, tableMove, tableEnter, linkAt, inCode, type BlockKind, type LinkAt } from './commands';

export type InteractOptions = {
  /** [[글 제목]] 을 열 때 — 못 찾으면 false */
  openWiki?: (title: string) => boolean | void;
};

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? '⌘' : 'Ctrl';

function openLink(l: LinkAt, opts: InteractOptions) {
  if (l.wiki) opts.openWiki?.(l.wiki);
  else if (l.url) window.open(/^[a-z][\w+.-]*:|^\/|^#/i.test(l.url) ? l.url : 'https://' + l.url, '_blank', 'noopener');
}

// ── 선택 도구
type Tool = { label: string; title: string; cls?: string; run: (v: EditorView) => unknown };
const TOOLS: (Tool | null)[] = [
  { label: 'B', title: `굵게 (${MOD}+B)`, cls: 'b', run: wrap('**') },
  { label: 'I', title: `기울임 (${MOD}+I)`, cls: 'i', run: wrap('*') },
  { label: 'S', title: `취소선 (${MOD}+Shift+X)`, cls: 's', run: wrap('~~') },
  { label: '</>', title: `코드 (${MOD}+\`)`, cls: 'code', run: wrap('`') },
  { label: '형광', title: `형광펜 (${MOD}+Shift+H)`, cls: 'hl', run: wrap('==') },
  { label: '링크', title: `링크 (${MOD}+K)`, run: link },
  null,
  { label: 'H2', title: `제목 2 (${MOD}+Alt+2)`, run: (v) => turnInto(v, 'h2') },
  { label: 'H3', title: `제목 3 (${MOD}+Alt+3)`, run: (v) => turnInto(v, 'h3') },
  { label: '•', title: `글머리 목록 (${MOD}+Shift+8)`, run: (v) => turnInto(v, 'bullet') },
  { label: '☐', title: `할 일 (${MOD}+Shift+9)`, run: (v) => turnInto(v, 'todo') },
  { label: '❝', title: '인용', run: (v) => turnInto(v, 'quote') }
];

const bubble = ViewPlugin.fromClass(class {
  dom: HTMLElement;
  down = false;
  onDown: () => void; onUp: () => void; onScroll: () => void;
  constructor(readonly view: EditorView) {
    const dom = this.dom = document.createElement('div');
    dom.className = 'cm-bubble';
    dom.setAttribute('role', 'toolbar');
    dom.setAttribute('aria-label', '서식');
    dom.hidden = true;
    for (const t of TOOLS) {
      if (!t) { dom.append(Object.assign(document.createElement('span'), { className: 'sep' })); continue; }
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = t.label; b.title = t.title; b.setAttribute('aria-label', t.title);
      if (t.cls) b.className = t.cls;
      b.addEventListener('mousedown', (e) => { e.preventDefault(); t.run(view); });   // 선택이 풀리지 않게
      dom.append(b);
    }
    document.body.append(dom);
    // 끌어서 고르는 동안은 숨기고, 손을 떼면 보여 줌
    this.onDown = () => { this.down = true; dom.hidden = true; };
    this.onUp = () => { if (this.down) { this.down = false; this.place(); } };
    this.onScroll = () => { if (!dom.hidden) this.place(); };
    view.contentDOM.addEventListener('mousedown', this.onDown);
    document.addEventListener('mouseup', this.onUp);
    window.addEventListener('scroll', this.onScroll, true);
  }
  update(u: ViewUpdate) {
    if (u.selectionSet || u.focusChanged || u.docChanged || u.geometryChanged) this.place();
  }
  place() {
    const { view, dom } = this;
    view.requestMeasure({
      key: this,
      read: () => {
        const r = view.state.selection.main;
        if (r.empty || !view.hasFocus || this.down || view.composing) return null;
        const a = view.coordsAtPos(r.from, 1), b = view.coordsAtPos(r.to, -1);
        if (!a || !b) return null;
        return { top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom), left: a.top === b.top ? (a.left + b.right) / 2 : a.left + 60 };
      },
      write: (m) => {
        if (!m) { dom.hidden = true; return; }
        dom.hidden = false;
        const w = dom.offsetWidth, h = dom.offsetHeight;
        const above = m.top - h - 8;
        dom.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, m.left - w / 2))}px`;
        dom.style.top = `${above < 64 ? m.bottom + 8 : above}px`;
      }
    });
  }
  destroy() {
    this.view.contentDOM.removeEventListener('mousedown', this.onDown);
    document.removeEventListener('mouseup', this.onUp);
    window.removeEventListener('scroll', this.onScroll, true);
    this.dom.remove();
  }
});

// ── 입력 보조
const PAIR: Record<string, string> = { '*': '*', '`': '`', '~': '~', '=': '=', '[': ']', '(': ')' };
const typing = EditorView.inputHandler.of((view, from, to, text) => {
  if (view.composing || text.length !== 1) return false;
  const { state } = view;
  const sel = state.selection.main;
  // 고른 글자에 기호를 치면 지우지 않고 감쌈 (한 줄 안에서만)
  if (PAIR[text] && !sel.empty && from === sel.from && to === sel.to && state.doc.lineAt(from).number === state.doc.lineAt(to).number && !inCode(state, from)) {
    view.dispatch({ changes: [{ from, insert: text }, { from: to, insert: PAIR[text] }], selection: { anchor: from + 1, head: to + 1 }, userEvent: 'input.type' });
    return true;
  }
  // [] + 스페이스 → 할 일
  if (text === ' ' && from === to) {
    const l = state.doc.lineAt(from);
    const m = /^([ \t]*)(?:[-*+] )?\[\]$/.exec(l.text.slice(0, from - l.from));
    if (m && !inCode(state, l.from)) {
      const insert = m[1] + '- [ ] ';
      view.dispatch({ changes: { from: l.from, to: from, insert }, selection: { anchor: l.from + insert.length }, userEvent: 'input.type' });
      return true;
    }
  }
  return false;
});

/** ``` 를 치고 Enter → 닫는 ``` 까지 넣고 커서는 가운데 */
function closeFence(view: EditorView) {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty) return false;
  const l = state.doc.lineAt(r.head);
  const m = /^([ \t]*)(```+|~~~+)[^`\s]*$/.exec(l.text);
  if (!m || r.head !== l.to) return false;
  let node: any = syntaxTree(state).resolveInner(l.from + m[1].length, 1);
  while (node && node.name !== 'FencedCode') node = node.parent;
  // 이 줄이 여는 줄이고 아직 닫히지 않았을 때만
  if (!node || state.doc.lineAt(node.from).number !== l.number || node.getChildren('CodeMark').length > 1) return false;
  view.dispatch({ changes: { from: l.to, insert: `\n${m[1]}\n${m[1]}${m[2]}` }, selection: { anchor: l.to + 1 + m[1].length }, scrollIntoView: true, userEvent: 'input' });
  return true;
}

const idle = (run: (v: EditorView) => boolean) => (v: EditorView) => completionStatus(v.state) !== 'active' && run(v);
const turn = (kind: BlockKind) => (v: EditorView) => turnInto(v, kind);

export function interactions(opts: InteractOptions = {}): Extension {
  return [
    bubble,
    typing,
    Prec.highest(keymap.of([
      { key: 'Enter', run: idle((v) => closeFence(v) || tableEnter(v)) },
      { key: 'Tab', run: idle(tableMove(1)) },
      { key: 'Shift-Tab', run: idle(tableMove(-1)) }
    ])),
    keymap.of([
      { key: 'Mod-Alt-0', run: turn('text') },
      { key: 'Mod-Alt-1', run: turn('h1') },
      { key: 'Mod-Alt-2', run: turn('h2') },
      { key: 'Mod-Alt-3', run: turn('h3') },
      { key: 'Mod-Shift-7', run: turn('number') },
      { key: 'Mod-Shift-8', run: turn('bullet') },
      { key: 'Mod-Shift-9', run: turn('todo') },
      { key: 'Mod-Shift-h', run: wrap('==') }
    ]),
    // 링크 위에 마우스: 주소와 여는 방법
    hoverTooltip((view, pos) => {
      const l = linkAt(view.state, pos);
      if (!l) return null;
      return {
        pos: l.from, end: l.to, above: true,
        create: () => {
          const dom = document.createElement('div');
          dom.className = 'cm-linktip';
          const a = document.createElement('button');
          a.type = 'button';
          a.textContent = l.wiki ? `글 열기 · ${l.wiki}` : l.url!;
          a.addEventListener('mousedown', (e) => { e.preventDefault(); openLink(l, opts); });
          const hint = document.createElement('span');
          hint.textContent = `${MOD}+클릭`;
          dom.append(a, hint);
          return { dom };
        }
      };
    }, { hoverTime: 350 }),
    // Ctrl(⌘)+클릭으로 링크 열기
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const l = pos == null ? null : linkAt(view.state, pos);
        if (!l) return false;
        e.preventDefault();
        openLink(l, opts);
        return true;
      }
    })
  ];
}
