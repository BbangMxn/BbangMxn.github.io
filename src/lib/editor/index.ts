// 글 편집기 (CodeMirror 6) — 옵시디언처럼 쓰는 마크다운 편집기
//   · 라이브 미리보기 (livepreview.ts)
//   · '/' 블록 메뉴 · '[[' 글 연결 추천
//   · Ctrl+B / I / K / `, 목록 · 인용 이어 쓰기, 사진 붙여넣기 · 끌어놓기
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, drawSelection, dropCursor, placeholder as placeholderExt } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { tags as t } from '@lezer/highlight';
import { livePreview } from './livepreview';
import { interactions } from './interact';
import { wrap, link, prefixChange, type BlockKind } from './commands';

export type LinkTarget = { title: string; folder: string };
export type EditorOptions = {
  parent: HTMLElement;
  placeholder?: string;
  mediaUrl: (name: string) => string;
  /** [[ 추천에 쓸 글 목록 */
  linkTargets: () => LinkTarget[];
  /** 사진 파일 → 올리고 나서 넣을 마크다운 */
  upload: (file: File) => Promise<string>;
  /** 사진 고르기 창 열기 (블록 메뉴 '사진') */
  pickImage: () => Promise<File[]>;
  onChange: (doc: string) => void;
  onSave?: () => void;
  /** [[글 제목]] 을 Ctrl+클릭 · '글 열기'로 열 때 */
  openWiki?: (title: string) => boolean | void;
};

// ── 글자 모양 (코드 블록 안 색은 사이트의 shiki 변수와 맞춤)
const style = HighlightStyle.define([
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--mute)' },
  { tag: t.monospace, fontFamily: 'var(--mono)' },
  { tag: t.url, color: 'var(--mute)' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--cm-kw)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--cm-str)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--dim)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--cm-num)' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--cm-type)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--cm-fn)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--cm-prop)' }
]);

// ── '/' 블록 메뉴 (노션처럼): 줄 어디서나 '/' → 고르면 그 줄을 바꾸거나 블록을 넣음
//   turn: 지금 줄의 모양을 바꿈 (글자는 그대로)   block: 블록을 넣음 (글자가 있는 줄이면 아래 줄에)   run: 직접 처리
type Block = { label: string; keys: string; hint: string; icon: string; turn?: Exclude<BlockKind, 'code'>; block?: string; caret?: number; run?: (view: EditorView, from: number, to: number) => void };
const put = (text: string, caret = text.length) => (view: EditorView, from: number, to: number) => {
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + caret }, scrollIntoView: true });
};

// 설계 문서의 모양: 무엇을 → 왜 → 어떻게 → 실패하면 → 쓰지 않은 방법
const DESIGN_DOC = `이 문서는 [무엇]의 설계도다. [다루는 것]을 적는다. [이어지는 것]은 [[글 제목]]에 있다.

마지막 확인: [날짜]

## 1. 하는 일
[맡은 일 한 줄]

## 2. 목표와 비목표
### 목표
- [지키는 것]

### 비목표
- [하지 않는 것]

## 3. 전체 구조
\`\`\`
[들어오는 것] ──▶ [하는 일] ──▶ [나가는 것]
\`\`\`

## 4. 자세한 설계
[흐름, 주고받는 모양, 상태, 표]

## 5. 실패했을 때
| 일어난 일 | 하는 일 |
| --- | --- |
| [실패] | [처리] |

## 6. 검토한 대안
| 대안 | 쓰지 않은 이유 |
| --- | --- |
| [다른 방법] | [이유] |
`;

function blocks(opts: EditorOptions): Block[] {
  return [
    { label: '텍스트', keys: 'text plain paragraph 텍스트 본문 일반', hint: '', icon: 'T', turn: 'text' },
    { label: '제목 1', keys: 'h1 heading 제목 큰', hint: '#', icon: 'H1', turn: 'h1' },
    { label: '제목 2', keys: 'h2 heading 제목 중간', hint: '##', icon: 'H2', turn: 'h2' },
    { label: '제목 3', keys: 'h3 heading 제목 작은', hint: '###', icon: 'H3', turn: 'h3' },
    { label: '글머리 목록', keys: 'list bullet ul 목록', hint: '-', icon: '•', turn: 'bullet' },
    { label: '번호 목록', keys: 'list number ol 번호', hint: '1.', icon: '1.', turn: 'number' },
    { label: '할 일', keys: 'todo task check 체크 할일', hint: '[]', icon: '☐', turn: 'todo' },
    { label: '인용', keys: 'quote blockquote 인용', hint: '>', icon: '❝', turn: 'quote' },
    { label: '콜아웃 · 메모', keys: 'callout note info 콜아웃 메모', hint: '> [!note]', icon: 'ⓘ', turn: 'callout' },
    { label: '콜아웃 · 팁', keys: 'callout tip 콜아웃 팁', hint: '> [!tip]', icon: '✓', block: '> [!tip] ' },
    { label: '콜아웃 · 주의', keys: 'callout warning 콜아웃 주의 경고', hint: '> [!warning]', icon: '!', block: '> [!warning] ' },
    { label: '코드 블록', keys: 'code 코드', hint: '```', icon: '{ }', block: '```\n\n```', caret: 4 },
    { label: '표', keys: 'table 표', hint: 'Tab 으로 칸 이동', icon: '▦', block: '| 항목 | 내용 |\n| --- | --- |\n|  |  |', caret: 2 },
    { label: '설계 문서 틀', keys: 'template doc design 틀 설계 문서 양식', hint: '제목까지 한 번에', icon: '▤', block: DESIGN_DOC, caret: 0 },
    { label: '구분선', keys: 'hr divider line 구분', hint: '---', icon: '—', block: '---\n' },
    {
      label: '사진', keys: 'image img photo 사진 이미지', hint: '올리기', icon: '▣',
      run: async (view, from, to) => {
        view.dispatch({ changes: { from, to, insert: '' } });
        const files = await opts.pickImage();
        for (const f of files) await insertUpload(view, opts, f);
      }
    },
    {
      label: '글 링크', keys: 'link wiki 링크 연결', hint: '[[ ]]', icon: '⇢',
      run: (view, from, to) => { put('[[')(view, from, to); startCompletion(view); }
    }
  ];
}

/** '/' 메뉴에서 고른 것 적용. from~to: '/검색어' 자리 */
function applyBlock(b: Block, view: EditorView, from: number, to: number) {
  if (b.run) return b.run(view, from, to);
  const { state } = view;
  const l = state.doc.lineAt(from);
  const rest = (state.sliceDoc(l.from, from) + state.sliceDoc(to, l.to)).trim();
  if (b.turn) {
    // 줄 모양 바꾸기: '/검색어' 를 지우고 줄 앞 기호를 갈아 끼움 (한 번에 되돌릴 수 있게 변경 하나로)
    const cs = state.changes([prefixChange(state, l.number, b.turn), { from, to }]);
    view.dispatch({ changes: cs, selection: { anchor: cs.mapPos(from, 1) }, scrollIntoView: true });
    return;
  }
  const text = b.block!;
  const caret = b.caret ?? text.length;
  // 빈 줄(기호만 있는 줄 포함)이면 그 자리에, 글자가 있으면 아래 줄에 넣음
  const bare = !rest || /^(?:[-*+]|\d+[.)]|>)$/.test(rest);
  if (bare) { put(text, caret)(view, from, to); return; }
  const cs = state.changes([{ from, to }, { from: l.to, insert: '\n' + text }]);
  view.dispatch({ changes: cs, selection: { anchor: cs.mapPos(l.to, -1) + 1 + caret }, scrollIntoView: true });
}

function slashSource(opts: EditorOptions) {
  const all = blocks(opts);
  return (ctx: CompletionContext): CompletionResult | null => {
    const l = ctx.state.doc.lineAt(ctx.pos);
    const before = ctx.state.sliceDoc(l.from, ctx.pos);
    // 줄 맨 앞(목록 · 인용 기호 뒤 포함)이나 띄어쓰기 다음의 '/'
    const m = /(?:^|\s)\/([^\s/]*)$/.exec(before);
    if (!m) return null;
    const q = m[1].toLowerCase();
    const from = ctx.pos - m[1].length - 1;
    const options: Completion[] = all
      .filter((b) => !q || b.label.toLowerCase().includes(q) || b.keys.includes(q))
      .map((b, i) => ({ label: b.label, detail: b.hint, type: 'block', boost: 50 - i, info: undefined, apply: (view, _c, _f, to) => applyBlock(b, view, from, to), _icon: b.icon } as Completion));
    if (!options.length) return null;
    return { from, options, filter: false };
  };
}

function linkSource(opts: EditorOptions) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/\[\[[^\]\n|#]*$/);
    if (!m) return null;
    const from = m.from + 2;
    const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
    const seen = new Set<string>();
    const options: Completion[] = opts.linkTargets().filter((p) => p.title && !seen.has(p.title) && seen.add(p.title)).map((p) => ({
      label: p.title, detail: p.folder, type: 'link',
      apply: (view, _c, f, to) => {
        const insert = p.title + (after === ']]' ? '' : ']]');
        view.dispatch({ changes: { from: f, to, insert }, selection: { anchor: f + p.title.length + 2 } });
      }
    }));
    return { from, options, validFor: /^[^\]\n|#]*$/ };
  };
}

async function insertUpload(view: EditorView, opts: EditorOptions, file: File) {
  const tag = `![올리는 중… ${file.name}]()`;
  const at = view.state.selection.main.head;
  const lineStart = view.state.doc.lineAt(at).from === at;
  const insert = (lineStart ? '' : '\n') + tag + '\n';
  view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } });
  const swap = (text: string) => {
    const doc = view.state.doc.toString();
    const i = doc.indexOf(tag);
    if (i >= 0) view.dispatch({ changes: { from: i, to: i + tag.length, insert: text } });
  };
  try { swap(await opts.upload(file)); }
  catch (e) { swap(''); throw e; }
}

const theme = EditorView.theme({
  '&': { color: 'var(--body)', backgroundColor: 'transparent', fontSize: 'var(--fs-body)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--sans)', lineHeight: '1.8', overflow: 'visible' },
  '.cm-content': { padding: '4px 0 40vh', caretColor: 'var(--acc)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--acc)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'color-mix(in srgb, var(--acc) 28%, transparent) !important' },
  '.cm-placeholder': { color: 'var(--dim)' },
  '.cm-tooltip': { border: '1px solid var(--rule)', backgroundColor: 'var(--mod)', color: 'var(--h)', boxShadow: 'var(--pop-shadow)' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--sans)', maxHeight: '320px', minWidth: '260px', padding: '6px' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '7px 10px !important', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--s2)', color: 'var(--h)' },
  '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '16px', fontStyle: 'normal', fontFamily: 'var(--mono)', fontSize: '12px', color: 'var(--mute)' },
  '.cm-completionIcon': { display: 'none' },
  '.cm-completionLabel': { color: 'var(--h)' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--acc)' }
});

export function createEditor(opts: EditorOptions) {
  const extensions: Extension[] = [
    // 휴대폰: 위에 붙은 단추 줄(약 100px)에 커서가 가리지 않게 그만큼 띄워서 스크롤
    EditorView.scrollMargins.of(() => (matchMedia('(max-width: 760px)').matches ? { top: 108, bottom: 24 } : null)),
    history(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': '본문', spellcheck: 'false', autocorrect: 'off' }),
    markdown({ base: markdownLanguage, codeLanguages: languages }),
    syntaxHighlighting(style),
    livePreview({ mediaUrl: opts.mediaUrl }),
    interactions({ openWiki: opts.openWiki }),
    autocompletion({
      override: [slashSource(opts), linkSource(opts)],
      icons: false,
      addToOptions: [{ render: (c) => { const s = document.createElement('span'); s.className = 'cm-blk-ico'; s.textContent = (c as any)._icon ?? (c.type === 'link' ? '⇢' : ''); return s; }, position: 20 }]
    }),
    placeholderExt(opts.placeholder ?? ''),
    keymap.of([
      { key: 'Mod-b', run: wrap('**') },
      { key: 'Mod-i', run: wrap('*') },
      { key: 'Mod-`', run: wrap('`') },
      { key: 'Mod-Shift-x', run: wrap('~~') },
      { key: 'Mod-k', run: link },
      { key: 'Mod-s', run: () => { opts.onSave?.(); return true; }, preventDefault: true },
      // Ctrl+Enter 는 '반영' 단축키 — 기본 동작(빈 줄 넣기)이 본문을 바꾸지 않게 막음
      { key: 'Mod-Enter', run: () => true, preventDefault: true },
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab
    ]),
    EditorView.updateListener.of((u) => { if (u.docChanged) opts.onChange(u.state.doc.toString()); }),
    EditorView.domEventHandlers({
      paste(e, view) {
        const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
        if (files.length) { e.preventDefault(); files.reduce((p, f) => p.then(() => insertUpload(view, opts, f)), Promise.resolve()); return true; }
        // 글자를 고른 채 주소를 붙여넣으면 링크로
        const text = e.clipboardData?.getData('text/plain')?.trim() ?? '';
        const r = view.state.selection.main;
        if (!r.empty && /^https?:\/\/\S+$/.test(text)) {
          e.preventDefault();
          view.dispatch({ changes: { from: r.from, to: r.to, insert: `[${view.state.sliceDoc(r.from, r.to)}](${text})` } });
          return true;
        }
        return false;
      },
      drop(e, view) {
        const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        e.preventDefault();
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos != null) view.dispatch({ selection: { anchor: pos } });
        files.reduce((p, f) => p.then(() => insertUpload(view, opts, f)), Promise.resolve());
        return true;
      }
    }),
    theme
  ];
  const makeState = (doc: string) => EditorState.create({ doc, extensions });
  const view = new EditorView({ parent: opts.parent, state: makeState('') });
  return {
    view,
    /** 언어 · 글을 바꿀 때: 되돌리기 기록도 따로 */
    makeState,
    setState: (s: EditorState) => view.setState(s),
    focus: () => view.focus(),
    insertFiles: async (files: File[]) => { for (const f of files) await insertUpload(view, opts, f); },
    scrollToLine: (n: number) => {
      const l = view.state.doc.line(Math.min(Math.max(1, n), view.state.doc.lines));
      view.dispatch({ selection: { anchor: l.to }, effects: EditorView.scrollIntoView(l.from, { y: 'start', yMargin: 90 }) });
      view.focus();
    }
  };
}
export type Editor = ReturnType<typeof createEditor>;
