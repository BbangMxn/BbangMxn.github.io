// 글쓰기 작업 공간 (브라우저) — 탐색기 · 편집기 · 속성 · 자동 저장 · 반영
import { api, uploadFile } from './studio-client';
import { createEditor, type Editor } from './editor';
import { inReadingOrder } from './order.mjs';
import type { EditorState } from '@codemirror/state';
import { startCompletion } from '@codemirror/autocomplete';
import { blockAt, moveBlock, duplicateBlock, deleteBlock, turnInto, BLOCK_NAME, type Block, type BlockKind } from './editor/commands';

type Lang = 'ko' | 'ja';
type Text = { title: string; description: string; body: string };
type Folder = { id: number; slug: string; kind: 'project' | 'note'; ko: string | null; ja: string | null; posts: number; private: number };
type Row = { id: number; slug: string; draft: number; date: string; folder_id: number; ko: string | null; ja: string | null; pending: number };
type Post = {
  id: number; folderId: number; date: string; slug: string; tags: string[]; draft: boolean;
  texts: Partial<Record<Lang, Partial<Text>>>;
  pending: boolean; savedAt: string; everPublished: boolean; publicNow: boolean; folderSlug: string; publishedSlug: string;
  backlinks: { id: number; date: string; title: string }[];
};
type FolderText = { title: string; line: string; role: string; result: string; intro: string };
type FolderEdit = { id: number | null; slug: string; kind: 'project' | 'note'; cover: string | null; langs: string[]; period: string; state: string; link: string; featured: string | number; private: boolean; texts: Partial<Record<Lang, Partial<FolderText>>> };
type Init = { posts: Row[]; folders: Folder[]; post: Post | null; folder: FolderEdit | null; newFolder: 'project' | 'note' | null; user: string };

const LANGS: Lang[] = ['ko', 'ja'];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const folderName = (f?: Folder) => (f ? f.ko ?? f.ja ?? f.slug : '');
const rowTitle = (r: Row) => r.ko || r.ja || '';
const hhmm = (sqlUtc: string) => { const d = new Date(sqlUtc.replace(' ', 'T') + 'Z'); return isNaN(+d) ? '' : d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }); };

export function startWorkspace(init: Init) {
  let rows = init.posts;
  const folders = init.folders;
  let post: Post | null = null;
  let lang: Lang = 'ko';
  let texts: Record<Lang, Text> = { ko: blank(), ja: blank() };
  const states: Partial<Record<Lang, EditorState>> = {};
  let dirty = false, saving: Promise<void> | null = null, timer = 0, failed = false;
  const open = new Set<number>(JSON.parse(localStorage.getItem('ws-open') ?? '[]'));
  const ws = $('ws');
  let view: 'none' | 'post' | 'folder' = 'none';

  function blank(): Text { return { title: '', description: '', body: '' }; }
  const folderOf = (id: number) => folders.find((f) => f.id === id);

  // ── 편집기: 글 본문과 폴더 소개 글이 같은 편집기를 씀 (다른 점만 넘김)
  const makeEditor = (o: { parent: HTMLElement; placeholder: string; mediaSlug: () => string; uploadTo: () => string; skipSelf: boolean; onChange: (doc: string) => void; onSave: () => void }): Editor => createEditor({
    parent: o.parent,
    placeholder: o.placeholder,
    mediaUrl: (name) => `/media/posts/${o.mediaSlug()}/${encodeURIComponent(name)}`,
    linkTargets: () => rows.filter((r) => rowTitle(r) && !(o.skipSelf && r.id === post?.id)).map((r) => ({ title: rowTitle(r), folder: folderName(folderOf(r.folder_id)) })),
    upload: async (file) => {
      setState('사진 올리는 중…');
      const r = await uploadFile(file, o.uploadTo()).catch((e) => { setState(`사진 못 올림: ${e.message}`, 'error'); throw e; });
      return `![${file.name.replace(/\.[^.]+$/, '')}](${r.url})`;
    },
    pickImage: () => new Promise((res) => {
      const inp = $<HTMLInputElement>('img-pick');
      inp.onchange = () => { res([...(inp.files ?? [])]); inp.value = ''; };
      inp.click();
    }),
    // [[글 제목]] 열기 (Ctrl+클릭 · 링크 위 '글 열기')
    openWiki: (title) => {
      const r = rows.find((x) => x.ko === title || x.ja === title);
      if (r) openPost(r.id); else setState(`아직 없는 글 — ${title}`, 'error');
      return !!r;
    },
    onChange: o.onChange,
    onSave: o.onSave
  });
  const editor = makeEditor({
    parent: $('cm'),
    placeholder: "여기에 쓰세요 · '/' 로 블록 넣기 · '[[' 로 다른 글 연결",
    mediaSlug: () => folderOf(post?.folderId ?? 0)?.slug ?? 'files',
    uploadTo: () => `posts/${folderOf(post!.folderId)?.slug ?? 'files'}`,
    skipSelf: true,
    onChange: (doc) => { texts[lang].body = doc; changed(); scheduleToc(); },
    onSave: () => flush()
  });

  /** 다른 글 · 폴더를 열면 맨 위부터 */
  function toTop() { $('scroll').scrollTop = 0; if (innerWidth <= 760) scrollTo(0, 0); }

  // ── 상태 표시
  function setState(text: string, kind = '') { const s = $('state'); s.textContent = text; s.dataset.kind = kind; }
  function showSaved() {
    if (!post) return;
    if (failed) return;
    if (dirty || saving) { setState('저장 중…'); return; }
    if (post.pending) setState(`반영 안 됨 · ${hhmm(post.savedAt)} 저장`, 'pending');
    else setState(post.everPublished ? '사이트와 같음' : '아직 반영 전');
    const pubBtn = $<HTMLButtonElement>('publish');
    pubBtn.disabled = !post.pending && post.everPublished;
    $<HTMLButtonElement>('m-drop').disabled = !(post.pending && post.everPublished);
  }

  // ── 자동 저장 (임시본 한 줄 · HTML 변환 없음)
  function changed() {
    if (!post) return;
    dirty = true;
    setState('저장 중…');
    $<HTMLButtonElement>('publish').disabled = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => flush(), 1200);
  }
  function payload() {
    return {
      folderId: post!.folderId, date: post!.date, slug: post!.slug, tags: post!.tags, draft: post!.draft,
      texts: Object.fromEntries(LANGS.map((l) => [l, texts[l]]))
    };
  }
  async function flush(): Promise<void> {
    clearTimeout(timer);
    if (saving) { await saving; if (!dirty) return; }
    if (!post || !dirty) { if (post && !failed) showSaved(); return; }
    dirty = false;
    const p = post;
    saving = (async () => {
      try {
        const r = await api<{ savedAt: string }>('PUT', `/api/studio/posts/${p.id}/draft/`, payload());
        failed = false;
        p.pending = true; p.savedAt = r.savedAt;
        updateRow(p);
      } catch (e) {
        dirty = true; failed = true;
        setState(`저장 못 함 — ${(e as Error).message}`, 'error');
        timer = window.setTimeout(() => flush(), 5000);
      }
    })();
    await saving;
    saving = null;
    showSaved();
  }
  // 창을 닫거나 숨길 때 남은 변경 보내기
  const beacon = () => {
    if (!post || !dirty) return;
    clearTimeout(timer);
    fetch(`/api/studio/posts/${post.id}/draft/`, { method: 'PUT', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload()) })
      .catch(() => { dirty = true; changed(); });
    dirty = false;
    post.pending = true; post.savedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    showSaved();   // '저장 중…' 에 멈춰 있지 않게
  };
  addEventListener('pagehide', () => { if (post && view === 'post' && isBlank(post)) discardIfBlank(true); else beacon(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') beacon(); });

  // ── 반영 (사이트에 적용)
  async function publish() {
    if (!post) return;
    await flush();
    if (!LANGS.some((l) => texts[l].title.trim())) { setState('제목을 먼저 써 주세요', 'error'); $('title').focus(); return; }
    const btn = $<HTMLButtonElement>('publish');
    btn.disabled = true;
    setState('반영하는 중…');
    try {
      const body = { ...payload(), texts: Object.fromEntries(LANGS.map((l) => [l, texts[l].title.trim() || texts[l].body.trim() ? texts[l] : undefined])) };
      const r = await api<{ id: number; slug: string; folder: string }>('PUT', `/api/studio/posts/${post.id}/`, body);
      post.slug = r.slug; post.publishedSlug = r.slug; post.folderSlug = r.folder;
      post.pending = false; post.everPublished = true; post.publicNow = !post.draft;
      failed = false;
      renderProps(); updateRow(post, true);
      showSaved();
      setState(post.draft || folderOf(post.folderId)?.private ? '반영했습니다 · 나만 봄' : '반영했습니다 · 사이트에 공개됨');
    } catch (e) {
      setState(`반영 못 함 — ${(e as Error).message}`, 'error');
      btn.disabled = false;
    }
  }

  // ── 빈 새 글 치우기: '＋ 새 글'로 만들고 아무것도 안 쓴 채 떠나면 지움 (탐색기에 '제목 없음'이 쌓이지 않게)
  const isBlank = (p: Post) => !p.everPublished && !p.tags.length && LANGS.every((l) => !texts[l].title.trim() && !texts[l].body.trim() && !texts[l].description.trim());
  async function discardIfBlank(keepalive = false) {
    if (!post || view !== 'post' || !isBlank(post)) return;
    const id = post.id;
    clearTimeout(timer); dirty = false;
    rows = rows.filter((r) => r.id !== id);
    post = null;
    if (localStorage.getItem('ws-last') === String(id)) localStorage.removeItem('ws-last');
    await fetch(`/api/studio/posts/${id}/`, { method: 'DELETE', keepalive }).catch(() => {});
    renderTree();
  }

  // ── 글 열기
  async function openPost(id: number, push = true) {
    if (post?.id === id && view === 'post') return;
    await flush();
    if (!(await leaveFolder())) return;
    await discardIfBlank();
    setState('여는 중…');
    try {
      const p = await api<Post>('GET', `/api/studio/posts/${id}/`);
      load(p);
      if (push) history.pushState({ id }, '', `/studio/post/${id}/`);
      localStorage.setItem('ws-last', String(id));
      closeDrawers();
    } catch (e) { setState((e as Error).message, 'error'); }
  }
  function load(p: Post) {
    post = p;
    failed = false; dirty = false;
    texts = { ko: { ...blank(), ...p.texts.ko } as Text, ja: { ...blank(), ...p.texts.ja } as Text };
    for (const l of LANGS) states[l] = editor.makeState(texts[l].body);
    toTop();
    lang = !texts.ko.title && !texts.ko.body && (texts.ja.title || texts.ja.body) ? 'ja' : 'ko';
    setView('post');
    open.add(p.folderId); saveOpen();
    setMode(false);
    showLang();
    renderProps();
    renderTree();
    renderSide();
    showSaved();
    document.title = `${texts[lang].title || '제목 없음'} — 글 관리`;
  }

  // ── 언어
  function showLang() {
    editor.setState(states[lang]!);
    const t = $<HTMLTextAreaElement>('title');
    t.value = texts[lang].title; t.placeholder = lang === 'ko' ? '제목 없음' : 'タイトルなし'; t.lang = lang;
    fitTitle();
    $<HTMLInputElement>('p-desc').value = texts[lang].description;
    $('cm').lang = lang; $('read').lang = lang;   // 글꼴 순서 · 줄바꿈 규칙이 쓰는 언어를 따라감
    document.querySelectorAll<HTMLButtonElement>('#langs [data-lang]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.lang === lang));
      b.querySelector('.led')!.classList.toggle('on', !!(texts[b.dataset.lang as Lang].title.trim() || texts[b.dataset.lang as Lang].body.trim()));
    });
    renderCrumb();
    scheduleToc(0);
    if (reading) renderRead();
  }
  document.querySelectorAll<HTMLButtonElement>('#langs [data-lang]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.lang === lang) return;
    if (view === 'folder') { fStates[lang] = fEditor.view.state; lang = b.dataset.lang as Lang; showFolderLang(); return; }
    states[lang] = editor.view.state;
    lang = b.dataset.lang as Lang;
    showLang();
  }));

  // ── 제목
  const fitTitle = () => { const t = $<HTMLTextAreaElement>('title'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
  $<HTMLTextAreaElement>('title').addEventListener('input', (e) => {
    const t = e.target as HTMLTextAreaElement;
    if (t.value.includes('\n')) t.value = t.value.replace(/\n/g, '');
    texts[lang].title = t.value; fitTitle(); changed(); renderCrumb();
    document.querySelector(`#langs [data-lang="${lang}"] .led`)?.classList.toggle('on', !!t.value.trim());
  });
  // 한글 입력 중(조합 중) Enter 는 글자 확정용 — 이때 본문으로 넘어가면 마지막 글자가 깨지거나 본문으로 딸려 감
  const composing = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229;
  $<HTMLTextAreaElement>('title').addEventListener('keydown', (e) => {
    if (composing(e)) return;
    const t = e.target as HTMLTextAreaElement;
    // ↓ 는 제목 끝에서만 (제목이 두 줄로 넘어가면 안에서 움직일 수 있게)
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && t.selectionStart === t.value.length)) { e.preventDefault(); editor.view.dispatch({ selection: { anchor: 0 } }); editor.focus(); }
  });
  addEventListener('resize', fitTitle);

  // ── 속성 (제목 아래)
  const folderSel = $<HTMLSelectElement>('p-folder');
  function renderProps() {
    if (!post) return;
    $<HTMLInputElement>('p-date').value = post.date;
    folderSel.value = String(post.folderId);
    $<HTMLInputElement>('p-slug').value = /^untitled-/.test(post.slug) ? '' : post.slug;
    $('p-slug-pre').textContent = `/${folderOf(post.folderId)?.slug ?? ''}/`;
    const pub = $('p-public');
    pub.setAttribute('aria-pressed', String(!post.draft));
    pub.textContent = post.draft ? '비공개' : '공개';
    const hiddenFolder = !!folderOf(post.folderId)?.private;
    $('p-public-note').textContent = hiddenFolder ? '폴더가 비공개라 나만 봄' : post.draft ? (post.publicNow ? '반영하면 사이트에서 내려가고 나만 봄' : '나만 봄 — 로그인하면 사이트에서도 읽음') : (post.publicNow ? '사이트에 공개 중' : '반영하면 누구나 봄');
    renderTags();
    const view = $<HTMLAnchorElement>('m-view');
    view.href = `/${post.folderSlug}/${post.publishedSlug}/`;
    view.toggleAttribute('hidden', !post.everPublished);   // 비공개 글도 주인은 사이트에서 읽음
  }
  function renderTags() {
    const box = $('p-tags');
    box.querySelectorAll('.tag').forEach((n) => n.remove());
    const input = $('p-tag-in');
    for (const t of post!.tags) {
      const chip = document.createElement('span');
      chip.className = 'tag';
      chip.innerHTML = `#${esc(t)}<button type="button" aria-label="${esc(t)} 태그 빼기">×</button>`;
      chip.querySelector('button')!.onclick = () => { post!.tags = post!.tags.filter((x) => x !== t); renderTags(); changed(); };
      box.insertBefore(chip, input);
    }
  }
  const addTag = (inp: HTMLInputElement) => {
    const v = inp.value.trim().replace(/^#/, '').replace(/,/g, '');
    if (v && post && !post.tags.includes(v)) { post.tags.push(v); renderTags(); changed(); }
    inp.value = '';
  };
  // 입력하다 다른 곳을 눌러도 태그가 사라지지 않게
  $<HTMLInputElement>('p-tag-in').addEventListener('blur', (e) => addTag(e.target as HTMLInputElement));
  $<HTMLInputElement>('p-tag-in').addEventListener('keydown', (e) => {
    const inp = e.target as HTMLInputElement;
    if ((e.key === 'Enter' || e.key === ',') && !composing(e)) {
      e.preventDefault();
      addTag(inp);
    } else if (e.key === 'Backspace' && !inp.value && post!.tags.length) { post!.tags.pop(); renderTags(); changed(); }
  });
  $<HTMLInputElement>('p-date').addEventListener('change', (e) => { post!.date = (e.target as HTMLInputElement).value; changed(); });
  folderSel.addEventListener('change', () => { post!.folderId = Number(folderSel.value); open.add(post!.folderId); saveOpen(); renderProps(); changed(); updateRow(post!); renderSide(); });
  $<HTMLInputElement>('p-slug').addEventListener('input', (e) => { post!.slug = (e.target as HTMLInputElement).value.trim(); changed(); });
  $<HTMLInputElement>('p-desc').addEventListener('input', (e) => { texts[lang].description = (e.target as HTMLInputElement).value; changed(); });
  $('p-public').addEventListener('click', () => { post!.draft = !post!.draft; renderProps(); changed(); });

  // ── 탐색기
  const saveOpen = () => localStorage.setItem('ws-open', JSON.stringify([...open]));
  function updateRow(p: Post, published = false) {
    const r = rows.find((x) => x.id === p.id);
    if (r) Object.assign(r, { ko: texts.ko.title || null, ja: texts.ja.title || null, folder_id: p.folderId, date: p.date, pending: p.pending ? 1 : 0, ...(published ? { draft: p.draft ? 1 : 0 } : {}) });
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
    renderTree();
  }
  function renderTree() {
    const q = $<HTMLInputElement>('find').value.trim().toLowerCase();
    const html: string[] = [];
    for (const kind of ['project', 'note'] as const) {
      const list = folders.filter((f) => f.kind === kind);
      if (!list.length) continue;
      html.push(`<p class="ex-sec"><span>${kind === 'project' ? '프로젝트' : '폴더'}</span></p>`);
      for (const f of list) {
        const ps = treeOrder(rows.filter((r) => r.folder_id === f.id)).filter((r) => !q || rowTitle(r).toLowerCase().includes(q));
        if (q && !ps.length && !folderName(f).toLowerCase().includes(q)) continue;
        const isOpen = !!q || open.has(f.id);
        html.push(`<div class="ex-folder" aria-expanded="${isOpen}" data-folder="${f.id}">
          <button type="button" class="tw" data-toggle="${f.id}" aria-expanded="${isOpen}"><svg class="caret" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="fk ${f.kind}"></span><span class="nm${f.private ? ' private' : ''}"${f.private ? ' title="비공개 폴더"' : ''}>${esc(folderName(f))}</span><span class="ct">${rows.filter((r) => r.folder_id === f.id).length}</span></button>
          <button type="button" class="fa" data-new="${f.id}" aria-label="${esc(folderName(f))}에 새 글" title="이 폴더에 새 글">＋</button>
          <a class="fa" href="/studio/folders/${f.id}/" data-finfo="${f.id}" aria-label="${esc(folderName(f))} 폴더 설정" title="폴더 설정">⋯</a>
        </div>`);
        if (isOpen) {
          const nos = numbers(f.id);
          const info = `<li class="ex-info"><a href="/studio/folders/${f.id}/" data-finfo="${f.id}"${view === 'folder' && fd?.id === f.id ? ' aria-current="page"' : ''}><span class="no">00</span><span class="t">${f.kind === 'project' ? '프로젝트 정보' : '폴더 정보'}</span></a></li>`;
          html.push(`<ul class="ex-posts">${info}${ps.map((r) => {
            const t = rowTitle(r);
            return `<li><a href="/studio/post/${r.id}/" data-id="${r.id}"${view === 'post' && r.id === post?.id ? ' aria-current="page"' : ''}><span class="no">${nos.get(r.id) ?? '—'}</span><span class="t${t ? '' : ' untitled'}${r.draft ? ' private' : ''}"${r.draft ? ' title="비공개"' : ''}>${esc(t || '제목 없음')}</span><span class="d">${r.date.slice(5).replace('-', '.')}</span></a></li>`;
          }).join('')}</ul>`);
          if (!ps.length) html.push(`<p class="ex-empty">${q ? '맞는 글 없음' : '아직 글 없음'}</p>`);
        }
      }
    }
    $('tree').innerHTML = html.join('') || '<p class="ex-empty">폴더가 없습니다. ＋ 폴더로 먼저 만들어 주세요.</p>';
  }
  $('tree').addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    const tg = el.closest<HTMLElement>('[data-toggle]');
    if (tg) { const id = Number(tg.dataset.toggle); open.has(id) ? open.delete(id) : open.add(id); saveOpen(); renderTree(); return; }
    const fi = el.closest<HTMLElement>('[data-finfo]');
    if (fi && !(e as MouseEvent).ctrlKey) { e.preventDefault(); openFolder(Number(fi.dataset.finfo)); return; }
    const nw = el.closest<HTMLElement>('[data-new]');
    if (nw) { newPost(Number(nw.dataset.new)); return; }
    const a = el.closest<HTMLAnchorElement>('a[data-id]');
    if (a && !(e as MouseEvent).ctrlKey && !(e as MouseEvent).metaKey) { e.preventDefault(); openPost(Number(a.dataset.id)); }
  });
  $('find').addEventListener('input', renderTree);
  $('find').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !composing(e)) { const a = $('tree').querySelector<HTMLAnchorElement>('a[data-id]'); if (a) openPost(Number(a.dataset.id)); }
    if (e.key === 'Escape') { ($('find') as HTMLInputElement).value = ''; renderTree(); editor.focus(); }
  });

  // ── 새 글: 바로 만들어 열고 제목에 커서
  async function newPost(folderId = post?.folderId ?? folders[0]?.id) {
    if (!folderId) { openFolder(null); return; }
    await flush();
    if (!(await leaveFolder())) return;
    await discardIfBlank();
    try {
      const r = await api<{ id: number; slug: string; folderId: number; date: string }>('POST', '/api/studio/posts/', { folderId });
      rows.unshift({ id: r.id, slug: r.slug, draft: 1, date: r.date, folder_id: r.folderId, ko: null, ja: null, pending: 0 });
      rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
      await openPost(r.id);
      $('title').focus();
    } catch (e) { setState((e as Error).message, 'error'); }
  }
  $('new-post').addEventListener('click', () => newPost());

  // ── 위치 표시
  function renderCrumb() {
    if (!post) return;
    const f = folderOf(post.folderId);
    $('crumb').innerHTML = `<a href="/studio/folders/${f?.id}/">${esc(folderName(f))}</a> / ${esc(texts[lang].title || '제목 없음')}`;
    document.title = `${texts[lang].title || '제목 없음'} — 글 관리`;
  }

  // ── 오른쪽: 목차 · 가리키는 글 · 같은 폴더
  let tocTimer = 0;
  function scheduleToc(ms = 300) { clearTimeout(tocTimer); tocTimer = window.setTimeout(renderToc, ms); }
  function renderToc() {
    const doc = cur().view.state.doc;
    const items: string[] = [];
    let fence = false;
    for (let i = 1; i <= doc.lines; i++) {
      const text = doc.line(i).text;
      if (/^\s*(```|~~~)/.test(text)) { fence = !fence; continue; }
      const m = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text);
      if (m && m[1].length >= 2) items.push(`<li class="d${m[1].length}"><a href="#" data-line="${i}">${esc(m[2].replace(/[*_`~]|\[\[|\]\]/g, ''))}</a></li>`);
    }
    $('toc').innerHTML = items.join('') || '<li class="side-none">## 소제목을 쓰면 여기에 나옵니다</li>';
  }
  $('toc').addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-line]');
    if (!a) return;
    e.preventDefault();
    if (reading) setMode(false);
    cur().scrollToLine(Number(a.dataset.line));
    closeDrawers();
  });
  function renderSide() {
    if (!post) return;
    const link = (id: number, title: string, date: string) => `<li><a href="/studio/post/${id}/" data-id="${id}"><span class="d">${date.slice(2).replace(/-/g, '.')}</span>${esc(title || '제목 없음')}</a></li>`;
    $('back').innerHTML = post.backlinks.length ? post.backlinks.map((b) => link(b.id, b.title, b.date)).join('') : '<li class="side-none">[[이 글 제목]] 으로 연결한 글이 없습니다</li>';
    const same = rows.filter((r) => r.folder_id === post!.folderId && r.id !== post!.id).slice(0, 12);
    $('same').innerHTML = same.length ? same.map((r) => link(r.id, rowTitle(r), r.date)).join('') : '<li class="side-none">다른 글이 없습니다</li>';
  }
  for (const id of ['back', 'same']) $(id).addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-id]');
    if (a && !(e as MouseEvent).ctrlKey) { e.preventDefault(); openPost(Number(a.dataset.id)); }
  });

  // ── 읽기 화면: 서버가 사이트와 같은 방법으로 HTML 을 만듦
  let reading = false;
  async function renderRead() {
    const box = $('read');
    box.innerHTML = '<p class="hint">사이트 모양으로 만드는 중…</p>';
    try {
      const r = await api<{ html: string }>('POST', '/api/studio/preview/', { md: editor.view.state.doc.toString(), folder: folderOf(post!.folderId)?.slug });
      box.innerHTML = r.html;
    } catch (e) { box.textContent = (e as Error).message; }
  }
  function setMode(read: boolean) {
    reading = read;
    $('mode').setAttribute('aria-pressed', String(read));
    $('mode').textContent = read ? '편집' : '읽기';
    $('cm').hidden = read; $('read').hidden = !read;
    $('props').toggleAttribute('inert', read);
    $<HTMLTextAreaElement>('title').readOnly = read;
    if (read) renderRead(); else editor.focus();
  }
  $('mode').addEventListener('click', () => post && setMode(!reading));

  // ── 더 보기 메뉴
  const more = $('more'), moreBtn = $('more-btn');
  const closeMore = () => { more.hidden = true; moreBtn.setAttribute('aria-expanded', 'false'); };
  moreBtn.addEventListener('click', (e) => { e.stopPropagation(); more.hidden = !more.hidden; moreBtn.setAttribute('aria-expanded', String(!more.hidden)); });
  document.addEventListener('click', (e) => { if (!more.contains(e.target as Node)) closeMore(); });
  $('m-drop').addEventListener('click', async () => {
    closeMore();
    if (!post || !confirm('반영 안 된 변경을 버리고 사이트에 나간 글로 되돌릴까요?')) return;
    clearTimeout(timer); dirty = false; await saving;
    await api('DELETE', `/api/studio/posts/${post.id}/draft/`);
    const id = post.id; post = null;
    await openPost(id, false);
  });
  $('m-delete').addEventListener('click', async () => {
    closeMore();
    if (!post || !confirm('이 글을 지울까요? 한국어 · 일본어 모두 지워지고 되돌릴 수 없습니다.')) return;
    clearTimeout(timer); dirty = false; await saving;
    await api('DELETE', `/api/studio/posts/${post.id}/`);
    rows = rows.filter((r) => r.id !== post!.id);
    post = null;
    setView('none'); $('crumb').textContent = ''; setState('');
    history.replaceState({}, '', '/studio/');
    renderTree();
  });
  $('publish').addEventListener('click', publish);

  // ── 줄 왼쪽 손잡이: ＋ 블록 넣기 · ⋮⋮ 끌어서 옮기기 / 누르면 블록 메뉴 (노션처럼)
  const gutter = $('gutter'), grip = $('gutter-grip'), dropLine = $('drop-line'), blockMenu = $('block-menu');
  const scroll = $('scroll');
  let gutterPos = 0, dragging = false;
  let gutterEl: HTMLElement | null = null, gutterTop = -1;
  // 손잡이를 그 줄 왼쪽에 놓음. 마우스는 올려 둔 줄, 터치는 누른 줄
  const placeGutter = (target: EventTarget | null) => {
    if (dragging || !blockMenu.hidden) return;
    if ((view === 'post' && reading) || view === 'none') { gutter.hidden = true; gutterEl = null; return; }
    const el = (target as HTMLElement | null)?.closest?.('.cm-line, .cm-lp-tablew') as HTMLElement | null;
    if (!el || !cur().view.dom.contains(el)) return;
    const r = el.getBoundingClientRect(), s = scroll.getBoundingClientRect();
    const top = Math.round(r.top - s.top + scroll.scrollTop);
    if (el === gutterEl && top === gutterTop && !gutter.hidden) return;   // 같은 줄 · 같은 자리면 다시 재지 않음
    gutterEl = el; gutterTop = top;
    // 첫 글자 줄 가운데에 맞춤 (제목처럼 위 여백이 큰 줄도)
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight) || 28;
    const mid = el.classList.contains('cm-line') ? (parseFloat(cs.paddingTop) || 0) + lh / 2 : 22;
    gutter.hidden = false;
    gutter.style.top = `${top + mid - 12}px`;
    // 글 왼쪽 여백 안에 — 휴대폰처럼 여백이 좁으면 화면 밖으로 나가지 않게
    gutter.style.left = `${Math.max(0, r.left - s.left - gutter.offsetWidth - 4)}px`;
    gutterPos = cur().view.posAtDOM(el);
  };
  const hideGutter = () => { gutter.hidden = true; gutterEl = null; };
  scroll.addEventListener('mousemove', (e) => placeGutter(e.target));
  scroll.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse' && !gutter.contains(e.target as Node)) placeGutter(e.target); });
  // 글자를 치기 시작하면 줄이 밀리므로 손잡이는 치움
  scroll.addEventListener('beforeinput', hideGutter, true);
  gutter.addEventListener('mousedown', (e) => e.preventDefault());
  $('gutter-add').addEventListener('click', () => {
    const v = cur().view;
    const b = blockAt(v.state, gutterPos);
    const empty = !v.state.sliceDoc(b.from, b.to).trim();
    const insert = empty ? '/' : '\n/';
    const at = empty ? b.from : b.to;
    v.dispatch({ changes: { from: at, to: b.to, insert }, selection: { anchor: at + insert.length }, scrollIntoView: true });
    v.focus();
    startCompletion(v);
  });

  // 끌기: 블록 경계마다 놓을 자리를 선으로 보여 주고, 놓으면 그 앞으로 옮김. 움직이지 않고 떼면 메뉴
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const v = cur().view;
    const b = blockAt(v.state, gutterPos);
    const x0 = e.clientX, y0 = e.clientY;
    let target: number | 'end' | null = null;
    try { grip.setPointerCapture(e.pointerId); } catch { /* 이미 끝난 터치 — 잡지 못해도 아래 흐름은 그대로 */ }
    let lastY = y0, raf = 0;
    // 놓을 자리: 손가락 밑 블록의 위 · 아래 가운데 가까운 쪽
    const aim = () => {
      const s = scroll.getBoundingClientRect();
      const lb = v.lineBlockAtHeight(lastY - v.documentTop);
      const tb = blockAt(v.state, lb.from);
      const top = v.lineBlockAt(tb.from).top + v.documentTop, bottom = v.lineBlockAt(tb.to).bottom + v.documentTop;
      const before = lastY < (top + bottom) / 2;
      target = before ? tb.from : tb.to >= v.state.doc.length ? 'end' : tb.to + 1;
      const c = v.contentDOM.getBoundingClientRect();
      dropLine.hidden = false;
      dropLine.style.top = `${(before ? top : bottom) - s.top + scroll.scrollTop}px`;
      dropLine.style.left = `${c.left - s.left}px`;
      dropLine.style.width = `${c.width}px`;
    };
    const edge = () => {
      raf = 0;
      if (!dragging) return;
      const page = exDrawer.matches;   // 휴대폰: 글 칸이 아니라 화면이 스크롤
      const s = scroll.getBoundingClientRect();
      const lo = page ? 120 : s.top + 48, hi = page ? innerHeight - 64 : s.bottom - 48;
      const step = lastY < lo ? -10 : lastY > hi ? 10 : 0;
      if (step) { page ? window.scrollBy(0, step) : (scroll.scrollTop += step); aim(); }
      raf = requestAnimationFrame(edge);
    };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      lastY = ev.clientY;
      if (!dragging) { dragging = true; ws.classList.add('dragging'); raf = requestAnimationFrame(edge); }
      aim();
    };
    const up = () => {
      cancelAnimationFrame(raf);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      ws.classList.remove('dragging');
      dropLine.hidden = true;
      const wasDrag = dragging;
      dragging = false;
      if (wasDrag) { if (target != null) moveBlock(v, b, target); hideGutter(); }
      else openBlockMenu(b);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });

  grip.addEventListener('contextmenu', (e) => e.preventDefault());

  // 블록 메뉴: 모양 바꾸기 · 복제 · 지우기
  const TURN: [BlockKind, string][] = [['text', 'T'], ['h1', 'H1'], ['h2', 'H2'], ['h3', 'H3'], ['bullet', '•'], ['number', '1.'], ['todo', '☐'], ['quote', '❝'], ['callout', 'ⓘ'], ['code', '{ }']];
  let menuBlock: Block | null = null;
  const closeBlockMenu = () => { blockMenu.hidden = true; menuBlock = null; };
  function openBlockMenu(b: Block) {
    menuBlock = b;
    // 표 · 코드는 모양 바꾸기가 뜻이 없으므로 복제 · 지우기만
    const canTurn = !/^(Table|FencedCode|CodeBlock|HTMLBlock)$/.test(b.name);
    blockMenu.innerHTML = (canTurn ? `<span class="sec">바꾸기</span>${TURN.map(([k, ic]) => `<button type="button" role="menuitem" data-turn="${k}"><span class="ic">${ic}</span>${BLOCK_NAME[k]}</button>`).join('')}<hr>` : '')
      + '<button type="button" role="menuitem" data-act="dup"><span class="ic">⧉</span>복제</button><button type="button" role="menuitem" data-act="del" class="danger"><span class="ic">✕</span>지우기</button>';
    blockMenu.hidden = false;
    const g = grip.getBoundingClientRect();
    blockMenu.style.left = `${Math.max(8, Math.min(innerWidth - blockMenu.offsetWidth - 8, g.left))}px`;
    blockMenu.style.top = `${Math.max(8, Math.min(innerHeight - blockMenu.offsetHeight - 8, g.bottom + 4))}px`;
  }
  blockMenu.addEventListener('mousedown', (e) => e.preventDefault());
  blockMenu.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
    const b = menuBlock;
    if (!btn || !b) return;
    const v = cur().view;
    closeBlockMenu();
    gutter.hidden = true;
    if (btn.dataset.turn) turnInto(v, btn.dataset.turn as BlockKind, b.from, b.to);
    else if (btn.dataset.act === 'dup') duplicateBlock(v, b);
    else deleteBlock(v, b);
  });
  document.addEventListener('mousedown', (e) => { if (!blockMenu.hidden && !blockMenu.contains(e.target as Node) && e.target !== grip) closeBlockMenu(); });

  // ── 칸 접기 · 펴기 — 넓은 화면에서는 자리를 비우고(기억함), 좁은 화면에서는 서랍으로 열고 닫음
  const root = document.documentElement;
  const exDrawer = matchMedia('(max-width: 760px)'), sideDrawer = matchMedia('(max-width: 1180px)');
  const exBtn = $('ex-toggle'), sideBtn = $('side-toggle'), focusBtn = $('focus-toggle');
  const remember = (key: string, hide: boolean) => hide ? localStorage.setItem(key, 'hide') : localStorage.removeItem(key);
  const syncPanels = () => {
    exBtn.setAttribute('aria-pressed', String(exDrawer.matches ? ws.dataset.ex === 'open' : !ws.classList.contains('no-ex')));
    sideBtn.setAttribute('aria-pressed', String(sideDrawer.matches ? ws.dataset.side === 'open' : !ws.classList.contains('no-side')));
    focusBtn.setAttribute('aria-pressed', String(root.classList.contains('no-top')));
    gutter.hidden = true;
  };
  const closeDrawers = () => { ws.dataset.ex = 'closed'; ws.dataset.side = 'closed'; syncPanels(); };
  const toggleEx = () => {
    if (exDrawer.matches) ws.dataset.ex = ws.dataset.ex === 'open' ? 'closed' : 'open';
    else remember('ws-ex', ws.classList.toggle('no-ex'));
    syncPanels();
  };
  const toggleSide = () => {
    if (sideDrawer.matches) ws.dataset.side = ws.dataset.side === 'open' ? 'closed' : 'open';
    else remember('ws-side', ws.classList.toggle('no-side'));
    syncPanels();
  };
  // 집중해서 쓰기: 위 메뉴와 양쪽 칸을 한 번에 숨기고, 다시 누르면 모두 되돌림
  const toggleFocus = () => {
    const hide = !root.classList.contains('no-top');
    root.classList.toggle('no-top', hide); remember('ws-top', hide);
    ws.classList.toggle('no-ex', hide); remember('ws-ex', hide);
    ws.classList.toggle('no-side', hide); remember('ws-side', hide);
    closeDrawers();
  };
  exBtn.addEventListener('click', toggleEx);
  sideBtn.addEventListener('click', toggleSide);
  focusBtn.addEventListener('click', toggleFocus);
  $('side-close').addEventListener('click', closeDrawers);
  $('scrim').addEventListener('click', closeDrawers);
  exDrawer.addEventListener('change', closeDrawers);
  sideDrawer.addEventListener('change', closeDrawers);
  syncPanels();

  // ── 단축키
  addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'Backslash' && !e.shiftKey) { e.preventDefault(); e.altKey ? toggleSide() : toggleEx(); }
    else if (mod && e.key === '.' && !e.shiftKey && !e.altKey) { e.preventDefault(); toggleFocus(); }
    else if (mod && e.key === 'Enter') { e.preventDefault(); if (view === 'post') publish(); }
    else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); view === 'folder' ? saveFolder() : flush(); }
    else if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); if (view === 'post') setMode(!reading); }
    else if (mod && e.key.toLowerCase() === 'k' && !editor.view.hasFocus) { e.preventDefault(); if (innerWidth <= 760) ws.dataset.ex = 'open'; $('find').focus(); }
    else if (e.key === 'Escape') { closeDrawers(); closeMore(); closeBlockMenu(); }
  });
  addEventListener('beforeunload', (e) => { if (saving || fdirty) e.preventDefault(); });
  addEventListener('popstate', () => {
    const m = /\/studio\/post\/(\d+)/.exec(location.pathname);
    const fm = /\/studio\/folders\/(\d+)/.exec(location.pathname);
    if (m) openPost(Number(m[1]), false);
    else if (fm) openFolder(Number(fm[1]), false);
    else if (/^\/studio\/?$/.test(location.pathname)) {   // 뒤로 가기로 첫 화면
      (async () => {
        await flush();
        if (!(await leaveFolder())) return;
        await discardIfBlank();
        post = null; fd = null;
        setView('none'); $('crumb').textContent = ''; setState(''); renderTree();
      })();
    }
  });

  // ── 화면 전환: 글 ↔ 폴더 · 프로젝트 정보(#00)
  function setView(v: 'none' | 'post' | 'folder') {
    view = v;
    $('empty').hidden = v !== 'none';
    $('article').hidden = v !== 'post';
    $('fdoc').hidden = v !== 'folder';
    for (const id of ['mode', 'publish']) $(id).hidden = v !== 'post';
    $('langs').hidden = v === 'none';
    document.querySelector<HTMLElement>('.doc-bar .more')!.hidden = v !== 'post';
    $('f-save').hidden = v !== 'folder';
    $('f-delete').hidden = v !== 'folder' || !fd?.id;
    $('side').querySelectorAll<HTMLElement>('section')[1].hidden = v === 'folder';
  }
  const cur = () => (view === 'folder' ? fEditor : editor);

  const rowKey = (r: Row) => ({ title: rowTitle(r), date: r.date, id: r.id });
  /** 사이트와 같은 글 번호: 제목의 번호, 없으면 공개된 글을 작성일 순으로 01, 02 … */
  function numbers(folderId: number) {
    return new Map(inReadingOrder(rows.filter((r) => r.folder_id === folderId && !r.draft), rowKey).map((r) => [r.item.id, r.numbered ? '' : r.no.slice(1)]));
  }
  /** 탐색기의 순서: 번호가 있는 폴더는 번호 순, 나머지는 최근 글 먼저 */
  function treeOrder(list: Row[]) {
    const o = inReadingOrder(list, rowKey);
    return o[0]?.numbered ? o.map((r) => r.item) : list;
  }
  function fillFolderSelect() {
    folderSel.innerHTML = ['project', 'note'].map((k) => `<optgroup label="${k === 'project' ? '프로젝트' : '폴더'}">${folders.filter((f) => f.kind === k).map((f) => `<option value="${f.id}">${esc(folderName(f))}</option>`).join('')}</optgroup>`).join('');
    if (post) folderSel.value = String(post.folderId);
  }

  // ── 폴더 · 프로젝트 정보: 프로필 고치듯이 칸을 채우고 '저장' (저장하면 사이트에 바로 반영)
  let fd: FolderEdit | null = null;
  let ftexts: Record<Lang, FolderText> = { ko: fblank(), ja: fblank() };
  const fStates: Partial<Record<Lang, EditorState>> = {};
  let fdirty = false, fsaving = false;
  function fblank(): FolderText { return { title: '', line: '', role: '', result: '', intro: '' }; }
  function blankFolder(kind: 'project' | 'note'): FolderEdit { return { id: null, slug: '', kind, cover: null, langs: [], period: '', state: '', link: '', featured: '', private: false, texts: {} }; }

  const fEditor = makeEditor({
    parent: $('f-cm'),
    placeholder: "이 프로젝트 · 폴더를 소개하는 글 · '/' 로 블록 넣기",
    mediaSlug: () => fd?.slug || 'files',
    uploadTo: () => `folders/${fd?.slug || 'new'}`,
    skipSelf: false,
    onChange: (doc) => { ftexts[lang].intro = doc; fchanged(); scheduleToc(); },
    onSave: () => saveFolder()
  });

  function fchanged() { fdirty = true; setState('저장 안 됨', 'pending'); }
  function fshowState() { setState(fd?.id ? (fdirty ? '저장 안 됨' : fd.private ? '저장됨 · 나만 봄' : '저장됨 · 사이트에 반영됨') : '새 폴더 — 이름을 쓰고 저장', fdirty ? 'pending' : ''); }

  /** 폴더 정보를 고치다 다른 곳으로 갈 때: 바뀐 게 있으면 저장 (실패하면 머묾) */
  async function leaveFolder() {
    if (view !== 'folder' || !fdirty) return true;
    return saveFolder();
  }

  async function openFolder(id: number | null, push = true) {
    await flush();
    if (view === 'folder' && fd?.id === id && id != null) return;
    if (!(await leaveFolder())) return;
    await discardIfBlank();
    if (id == null) { openFolderData(blankFolder('project'), push); return; }
    setState('여는 중…');
    try { openFolderData(await api<FolderEdit>('GET', `/api/studio/folders/${id}/`), push); }
    catch (e) { setState((e as Error).message, 'error'); }
  }
  function openFolderData(data: FolderEdit, push = true) {
    fd = data; fdirty = false;
    ftexts = { ko: { ...fblank(), ...data.texts.ko } as FolderText, ja: { ...fblank(), ...data.texts.ja } as FolderText };
    for (const l of LANGS) fStates[l] = fEditor.makeState(ftexts[l].intro);
    if (!ftexts.ko.title && ftexts.ja.title) lang = 'ja';
    if (data.id) { open.add(data.id); saveOpen(); }
    setView('folder');
    toTop();
    renderFolderProps();
    showFolderLang();
    renderFolderSide();
    renderTree();
    fshowState();
    const url = data.id ? `/studio/folders/${data.id}/` : '/studio/folders/new/';
    if (push) history.pushState({ folder: data.id }, '', url); else history.replaceState({ folder: data.id }, '', url);
    closeDrawers();
    if (!data.id) $('f-title').focus();
  }
  function showFolderLang() {
    fEditor.setState(fStates[lang]!);
    const t = ftexts[lang];
    const ti = $<HTMLTextAreaElement>('f-title');
    ti.value = t.title; ti.placeholder = lang === 'ko' ? '이름' : '名前'; ti.lang = lang; $('f-cm').lang = lang;
    ti.style.height = 'auto'; ti.style.height = ti.scrollHeight + 'px';
    for (const k of ['line', 'role', 'result'] as const) { const el = $<HTMLInputElement>(`f-${k}`); el.value = t[k]; el.lang = lang; }
    document.querySelectorAll<HTMLButtonElement>('#langs [data-lang]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.lang === lang));
      b.querySelector('.led')!.classList.toggle('on', !!ftexts[b.dataset.lang as Lang].title.trim());
    });
    renderFolderCrumb();
    scheduleToc(0);
  }
  function renderFolderCrumb() {
    const name = ftexts[lang].title || ftexts.ko.title || ftexts.ja.title || (fd?.id ? '' : '새 폴더');
    $('crumb').innerHTML = `${esc(name)} / 00 ${fd?.kind === 'project' ? '프로젝트 정보' : '폴더 정보'}`;
    document.title = `${name || '폴더'} — 글 관리`;
  }
  function renderFolderProps() {
    if (!fd) return;
    $('fdoc').classList.toggle('note', fd.kind === 'note');
    $('f-kicker').textContent = fd.kind === 'project' ? '프로젝트 정보' : '폴더 정보';
    document.querySelectorAll<HTMLButtonElement>('#fdoc [data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === fd!.kind)));
    const pub = $('f-public');
    pub.setAttribute('aria-pressed', String(!fd.private));
    pub.textContent = fd.private ? '비공개' : '공개';
    $('f-public-note').textContent = fd.private ? '안에 든 글까지 모두 나만 봄' : '공개한 글만 사이트에 나감';
    $<HTMLInputElement>('f-slug').value = fd.slug;
    $<HTMLInputElement>('f-period').value = fd.period ?? '';
    $<HTMLInputElement>('f-state').value = fd.state ?? '';
    $<HTMLInputElement>('f-link').value = fd.link ?? '';
    $<HTMLInputElement>('f-featured').value = String(fd.featured ?? '');
    const cov = $('f-cover');
    cov.classList.toggle('has', !!fd.cover);
    cov.style.backgroundImage = fd.cover ? `url("/media/${fd.cover}")` : '';
    cov.textContent = fd.cover ? '' : '없음 · 이름으로 표지';
    $('f-cover-del').hidden = !fd.cover;
    renderLangs();
    $('f-delete').hidden = !fd.id;
  }
  function renderLangs() {
    const box = $('f-langs');
    box.querySelectorAll('.tag').forEach((n) => n.remove());
    const input = $('f-lang-in');
    fd!.langs.forEach((t, i) => {
      const chip = document.createElement('span');
      chip.className = 'tag' + (i === 0 ? ' main' : '');
      chip.title = i === 0 ? '메인 언어 · 기술' : '누르면 메인으로';
      chip.innerHTML = `${esc(t)}<button type="button" aria-label="${esc(t)} 빼기">×</button>`;
      chip.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).tagName === 'BUTTON') { fd!.langs = fd!.langs.filter((x) => x !== t); }
        else if (i > 0) { fd!.langs = [t, ...fd!.langs.filter((x) => x !== t)]; }
        else return;
        renderLangs(); fchanged();
      });
      box.insertBefore(chip, input);
    });
  }
  function renderFolderSide() {
    if (!fd?.id) { $('same').innerHTML = '<li class="side-none">저장하면 이 폴더에 글을 쓸 수 있습니다</li>'; return; }
    const list = rows.filter((r) => r.folder_id === fd!.id);
    $('same').innerHTML = list.length ? list.map((r) => `<li><a href="/studio/post/${r.id}/" data-id="${r.id}"><span class="d">${r.date.slice(2).replace(/-/g, '.')}</span>${esc(rowTitle(r) || '제목 없음')}</a></li>`).join('') : '<li class="side-none">아직 글이 없습니다</li>';
  }

  // 칸 입력
  $<HTMLTextAreaElement>('f-title').addEventListener('input', (e) => {
    const t = e.target as HTMLTextAreaElement;
    if (t.value.includes('\n')) t.value = t.value.replace(/\n/g, '');
    ftexts[lang].title = t.value; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px';
    fchanged(); renderFolderCrumb();
    document.querySelector(`#langs [data-lang="${lang}"] .led`)?.classList.toggle('on', !!t.value.trim());
  });
  $<HTMLTextAreaElement>('f-title').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !composing(e)) { e.preventDefault(); $('f-line').focus(); } });
  for (const k of ['line', 'role', 'result'] as const) $(`f-${k}`).addEventListener('input', (e) => { ftexts[lang][k] = (e.target as HTMLInputElement).value; fchanged(); });
  for (const k of ['slug', 'period', 'state', 'link', 'featured'] as const) $(`f-${k}`).addEventListener('input', (e) => { (fd as any)[k] = (e.target as HTMLInputElement).value.trim(); fchanged(); });
  document.querySelectorAll<HTMLButtonElement>('#fdoc [data-kind]').forEach((b) => b.addEventListener('click', () => { fd!.kind = b.dataset.kind as 'project' | 'note'; renderFolderProps(); renderFolderCrumb(); fchanged(); }));
  $('f-public').addEventListener('click', () => { fd!.private = !fd!.private; renderFolderProps(); fchanged(); });
  $<HTMLInputElement>('f-lang-in').addEventListener('keydown', (e) => {
    const inp = e.target as HTMLInputElement;
    if ((e.key === 'Enter' || e.key === ',') && !e.isComposing) {
      e.preventDefault();
      const v = inp.value.trim().replace(/,/g, '');
      if (v && !fd!.langs.includes(v)) { fd!.langs.push(v); renderLangs(); fchanged(); }
      inp.value = '';
    } else if (e.key === 'Backspace' && !inp.value && fd!.langs.length) { fd!.langs.pop(); renderLangs(); fchanged(); }
  });
  // 대표 이미지 → R2
  const pickCover = () => $('f-cover-file').click();
  $('f-cover').addEventListener('click', pickCover);
  $('f-cover-pick').addEventListener('click', pickCover);
  $('f-cover-del').addEventListener('click', () => { fd!.cover = null; renderFolderProps(); fchanged(); });
  $<HTMLInputElement>('f-cover-file').addEventListener('change', async (e) => {
    const inp = e.target as HTMLInputElement;
    const file = inp.files?.[0];
    inp.value = '';
    if (!file) return;
    setState('대표 이미지 올리는 중…');
    try { const r = await uploadFile(file, `folders/${fd!.slug || 'new'}`); fd!.cover = r.key; renderFolderProps(); fchanged(); }
    catch (err) { setState(`못 올림: ${(err as Error).message}`, 'error'); }
  });

  /** 저장: 프로필과 같이 한 번에 (소개 글 HTML 도 이때 만듦) */
  async function saveFolder(): Promise<boolean> {
    if (!fd || fsaving) return false;
    fsaving = true;
    const btn = $<HTMLButtonElement>('f-save');
    btn.disabled = true;
    setState('저장 중…');
    try {
      const body = {
        kind: fd.kind, slug: fd.slug, cover: fd.cover, langs: fd.langs, period: fd.period, state: fd.state, link: fd.link, featured: fd.featured, private: fd.private,
        texts: Object.fromEntries(LANGS.map((l) => [l, ftexts[l]]))
      };
      const r = fd.id ? await api<{ id: number; slug: string }>('PUT', `/api/studio/folders/${fd.id}/`, body) : await api<{ id: number; slug: string }>('POST', '/api/studio/folders/', body);
      const isNew = !fd.id;
      fd.id = r.id; fd.slug = r.slug;
      const entry = { id: r.id, slug: r.slug, kind: fd.kind, ko: ftexts.ko.title || null, ja: ftexts.ja.title || null, posts: rows.filter((x) => x.folder_id === r.id).length, private: fd.private ? 1 : 0 };
      const i = folders.findIndex((x) => x.id === r.id);
      if (i >= 0) folders[i] = entry; else folders.push(entry);
      folders.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'project' ? -1 : 1));
      fdirty = false;
      open.add(r.id); saveOpen();
      fillFolderSelect(); renderFolderProps(); renderTree(); renderFolderSide(); renderFolderCrumb();
      if (isNew) history.replaceState({ folder: r.id }, '', `/studio/folders/${r.id}/`);
      setState(fd.private ? '저장했습니다 · 나만 봄' : '저장했습니다 · 사이트에 반영됨');
      return true;
    } catch (e) {
      setState(`저장 못 함 — ${(e as Error).message}`, 'error');
      return false;
    } finally { fsaving = false; btn.disabled = false; }
  }
  $('f-save').addEventListener('click', () => saveFolder());
  $('new-folder').addEventListener('click', () => openFolder(null));
  $('f-delete').addEventListener('click', async () => {
    if (!fd?.id) return;
    if (rows.some((r) => r.folder_id === fd!.id)) { setState('글이 남아 있는 폴더는 지울 수 없습니다 — 글을 먼저 옮기거나 지워 주세요', 'error'); return; }
    if (!confirm('이 폴더를 지울까요? 되돌릴 수 없습니다.')) return;
    try {
      await api('DELETE', `/api/studio/folders/${fd.id}/`);
      const id = fd.id;
      folders.splice(folders.findIndex((x) => x.id === id), 1);
      fd = null; fdirty = false;
      setView('none'); setState(''); $('crumb').textContent = '';
      fillFolderSelect(); renderTree();
      history.replaceState({}, '', '/studio/');
    } catch (e) { setState((e as Error).message, 'error'); }
  });

  // ── 시작 (글을 열기 전에는 편집 버튼을 숨김)
  fillFolderSelect();
  setView('none');
  renderTree();
  if (init.folder || init.newFolder) openFolderData(init.folder ?? blankFolder(init.newFolder ?? 'project'), false);
  else if (init.post) { load(init.post); history.replaceState({ id: init.post.id }, '', `/studio/post/${init.post.id}/`); localStorage.setItem('ws-last', String(init.post.id)); }
  else if (new URLSearchParams(location.search).has('new')) newPost(Number(new URLSearchParams(location.search).get('new')) || undefined);
  else {
    if (/\/studio\/post\//.test(location.pathname)) history.replaceState({}, '', '/studio/');   // 지워진 글 주소
    const last = Number(localStorage.getItem('ws-last'));
    // 마지막 글을 자동으로 열 때는 방문 기록을 새로 쌓지 않음 (뒤로 가기가 한 번에 되게)
    if (last && rows.some((r) => r.id === last)) openPost(last, false).then(() => history.replaceState({ id: last }, '', `/studio/post/${last}/`));
  }
}
