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

// ── '/' 블록 메뉴
type Block = { label: string; keys: string; hint: string; icon: string; run: (view: EditorView, from: number, to: number) => void };
const put = (text: string, caret = text.length) => (view: EditorView, from: number, to: number) => {
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + caret }, scrollIntoView: true });
};

function blocks(opts: EditorOptions): Block[] {
  return [
    { label: '제목 1', keys: 'h1 heading 제목 큰', hint: '#', icon: 'H1', run: put('# ') },
    { label: '제목 2', keys: 'h2 heading 제목 중간', hint: '##', icon: 'H2', run: put('## ') },
    { label: '제목 3', keys: 'h3 heading 제목 작은', hint: '###', icon: 'H3', run: put('### ') },
    { label: '글머리 목록', keys: 'list bullet ul 목록', hint: '-', icon: '•', run: put('- ') },
    { label: '번호 목록', keys: 'list number ol 번호', hint: '1.', icon: '1.', run: put('1. ') },
    { label: '할 일', keys: 'todo task check 체크 할일', hint: '- [ ]', icon: '☐', run: put('- [ ] ') },
    { label: '인용', keys: 'quote blockquote 인용', hint: '>', icon: '❝', run: put('> ') },
    { label: '콜아웃 · 메모', keys: 'callout note info 콜아웃 메모', hint: '> [!note]', icon: 'ⓘ', run: put('> [!note] ') },
    { label: '콜아웃 · 팁', keys: 'callout tip 콜아웃 팁', hint: '> [!tip]', icon: '✓', run: put('> [!tip] ') },
    { label: '콜아웃 · 주의', keys: 'callout warning 콜아웃 주의 경고', hint: '> [!warning]', icon: '!', run: put('> [!warning] ') },
    { label: '코드 블록', keys: 'code 코드', hint: '```', icon: '{ }', run: put('```\n\n```', 4) },
    { label: '표', keys: 'table 표', hint: '|', icon: '▦', run: put('| 항목 | 내용 |\n| --- | --- |\n|  |  |', 2) },
    { label: '구분선', keys: 'hr divider line 구분', hint: '---', icon: '—', run: put('---\n') },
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

function slashSource(opts: EditorOptions) {
  const all = blocks(opts);
  return (ctx: CompletionContext): CompletionResult | null => {
    const l = ctx.state.doc.lineAt(ctx.pos);
    const before = ctx.state.sliceDoc(l.from, ctx.pos);
    const m = /^(\s*(?:[-*+] |\d+\. |> )?)\/([^\s/]*)$/.exec(before);
    if (!m) return null;
    const q = m[2].toLowerCase();
    const from = l.from + m[1].length;
    const options: Completion[] = all
      .filter((b) => !q || b.label.toLowerCase().includes(q) || b.keys.includes(q))
      .map((b, i) => ({ label: b.label, detail: b.hint, type: 'block', boost: 50 - i, info: undefined, apply: (view, _c, _f, to) => b.run(view, from, to), _icon: b.icon } as Completion));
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

// ── 글자 감싸기 (Ctrl+B 등): 이미 감싸져 있으면 벗김
function wrap(left: string, right = left) {
  return (view: EditorView) => {
    const { state } = view;
    view.dispatch(state.changeByRange((r) => {
      const outer = state.sliceDoc(r.from - left.length, r.to + right.length);
      if (outer.startsWith(left) && outer.endsWith(right) && r.from >= left.length) {
        return { changes: [{ from: r.from - left.length, to: r.from }, { from: r.to, to: r.to + right.length }], range: { anchor: r.from - left.length, head: r.to - left.length } as any };
      }
      return { changes: [{ from: r.from, insert: left }, { from: r.to, insert: right }], range: { anchor: r.from + left.length, head: r.to + left.length } as any };
    }));
    return true;
  };
}
function link(view: EditorView) {
  const r = view.state.selection.main;
  const text = view.state.sliceDoc(r.from, r.to);
  const insert = `[${text}](https://)`;
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: text ? { anchor: r.from + text.length + 3, head: r.from + insert.length - 1 } : { anchor: r.from + 1 } });
  return true;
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
  '.cm-tooltip': { border: '1px solid var(--rule)', backgroundColor: 'var(--mod)', color: 'var(--h)', boxShadow: '0 12px 32px var(--shadow, rgba(0,0,0,.4))' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--sans)', maxHeight: '320px', minWidth: '260px', padding: '6px' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '7px 10px !important', borderRadius: '10px', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--s2)', color: 'var(--h)' },
  '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '16px', fontStyle: 'normal', fontFamily: 'var(--mono)', fontSize: '12px', color: 'var(--mute)' },
  '.cm-completionIcon': { display: 'none' },
  '.cm-completionLabel': { color: 'var(--h)' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--acc)' }
});

export function createEditor(opts: EditorOptions) {
  const extensions: Extension[] = [
    history(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': '본문', spellcheck: 'false', autocorrect: 'off' }),
    markdown({ base: markdownLanguage, codeLanguages: languages }),
    syntaxHighlighting(style),
    livePreview({ mediaUrl: opts.mediaUrl }),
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
