// 글 관리 화면(브라우저)에서 같이 쓰는 것: API 부르기 · 파일 올리기 · 언어 탭 · 저장 안 된 변경 표시

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body instanceof FormData || body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({ error: `응답 오류 (${r.status})` }));
  if (!r.ok) throw new Error(j.error ?? `오류 (${r.status})`);
  return j as T;
}

export async function uploadFile(file: File, prefix: string) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('prefix', prefix);
  return api<{ key: string; url: string }>('POST', '/api/studio/upload/', fd);
}

/** [data-tab="ko"] 버튼 ↔ [data-pane="ko"] 칸 */
export function langTabs(root: ParentNode = document) {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const show = (lang: string) => {
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === lang)));
    root.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== lang));
  };
  tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab!)));
  show(tabs[0]?.dataset.tab ?? 'ko');
  return show;
}

/** 언어 칸에 글자가 있는지 탭 옆 점으로 */
export function langDots(root: ParentNode = document) {
  const update = () => root.querySelectorAll<HTMLElement>('[data-tab]').forEach((t) => {
    const pane = root.querySelector<HTMLElement>(`[data-pane="${t.dataset.tab}"]`);
    const filled = !!pane && [...pane.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-key="title"], [data-key="name"]')].some((i) => i.value.trim());
    t.querySelector('.dot')?.classList.toggle('on', filled);
  });
  root.addEventListener('input', update);
  update();
  return update;
}

/** 저장 상태 · Ctrl+S · 나갈 때 경고 */
export function saveGuard(form: HTMLFormElement, status: HTMLElement, save: () => Promise<string | void>) {
  let dirty = false;
  const set = (t: string, kind = '') => { status.textContent = t; status.dataset.kind = kind; };
  const mark = () => { dirty = true; set('저장 안 된 변경이 있습니다', 'warn'); };
  form.addEventListener('input', mark);
  form.addEventListener('change', mark);
  addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); form.requestSubmit(); } });
  const btn = form.querySelector<HTMLButtonElement>('[type="submit"]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btn) btn.disabled = true;
    set('저장 중…');
    try {
      const msg = await save();
      dirty = false;
      set(msg || '저장했습니다', 'ok');
    } catch (err) {
      set(`저장 못 함: ${(err as Error).message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  return { mark, set, clean: () => { dirty = false; } };
}

/** 이름이 data-key 인 칸들을 객체로 · 객체를 칸들로 */
export function readPane(pane: ParentNode) {
  const o: Record<string, string> = {};
  pane.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-key]').forEach((i) => { o[i.dataset.key!] = i.value; });
  return o;
}
export function fillPane(pane: ParentNode, o: Record<string, any> = {}) {
  pane.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-key]').forEach((i) => { i.value = o[i.dataset.key!] ?? ''; });
}

/** 글상자 커서 자리에 글자 넣기 */
export function insertAtCursor(ta: HTMLTextAreaElement, text: string) {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  ta.value = value.slice(0, a) + text + value.slice(b);
  ta.selectionStart = ta.selectionEnd = a + text.length;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.focus();
}
