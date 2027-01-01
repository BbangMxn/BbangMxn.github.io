// 글 관리 쓰기: 검사 → (마크다운이면 HTML로 바꿔) → D1 · R2 에 저장
import { env } from 'cloudflare:workers';
import { renderMarkdown } from './markdown.mjs';
import { slugify } from './slug.mjs';
import type { Lang } from './i18n';

export const LANGS: Lang[] = ['ko', 'ja'];
export class Bad extends Error { status = 400; }

const str = (v: unknown, max = 300) => { const s = String(v ?? '').trim(); if (s.length > max) throw new Bad(`글자가 너무 깁니다 (${max}자까지)`); return s; };
const opt = (v: unknown, max = 300) => str(v, max) || null;
/** 본문: 앞뒤 공백도 글의 일부 (들여쓴 코드 등) → 자르지 않음 */
const raw = (v: unknown, max: number) => { const s = String(v ?? ''); if (s.length > max) throw new Bad(`글자가 너무 깁니다 (${max}자까지)`); return s; };
const list = (v: unknown, max = 40) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean))].slice(0, max);
const ym = (v: unknown) => { const s = str(v, 10); if (!s) return null; if (!/^\d{4}-\d{2}$/.test(s)) throw new Bad('년-월은 2025-04 형식'); return s; };
const slugOf = (v: unknown, fallback: string) => { const s = slugify(str(v, 120) || fallback); if (!s) throw new Bad('주소(slug)가 비었습니다'); return s; };
const json = (v: unknown) => JSON.stringify(v);

// ── 파일 (R2)
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' };
export async function upload(file: File, prefix: string) {
  const ext = TYPES[file.type];
  if (!ext) throw new Bad('png · jpg · webp · gif · pdf 만 올릴 수 있습니다');
  if (file.size > 15 * 1024 * 1024) throw new Bad('15MB까지 올릴 수 있습니다');
  const safePrefix = prefix.split('/').map((p) => slugify(p)).filter(Boolean).join('/') || 'files';
  const base = slugify(file.name.replace(/\.[^.]+$/, '')) || 'file';
  const key = `${safePrefix}/${base}-${Date.now().toString(36)}.${ext}`;
  await env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' } });
  await env.DB.prepare('INSERT OR REPLACE INTO media (key, type, size) VALUES (?1, ?2, ?3)').bind(key, file.type, file.size).run();
  return { key, url: `/media/${key}` };
}

const mediaFor = (folderSlug: string) => (name: string) => `/media/posts/${folderSlug}/${encodeURIComponent(name)}`;

// ── 글
export type PostInput = {
  folderId: number; slug?: string; date: string; draft: boolean; tags: string[] | string;
  texts: Partial<Record<Lang, { title?: string; description?: string; body?: string }>>;
};

export async function savePost(id: number | null, input: PostInput) {
  const folder = await env.DB.prepare('SELECT id, slug FROM folders WHERE id = ?1').bind(Number(input.folderId)).first<{ id: number; slug: string }>();
  if (!folder) throw new Bad('폴더를 골라 주세요');
  const date = str(input.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Bad('작성일은 2026-12-07 형식');
  const texts = LANGS.map((lang) => ({ lang, t: input.texts?.[lang] })).filter(({ t }) => t && (str(t.title, 200) || str(t.body, 200000)));
  if (!texts.length) throw new Bad('한국어나 일본어 중 하나는 제목을 써 주세요');
  for (const { lang, t } of texts) if (!str(t!.title, 200)) throw new Bad(`${lang === 'ko' ? '한국어' : '일본어'} 제목이 비었습니다`);
  const first = texts[0].t!;
  // 새 글은 'untitled-…' 임시 주소로 만들어짐 → 처음 반영할 때 제목으로 바꿈
  const slug = slugOf(/^untitled-/.test(String(input.slug ?? '')) ? '' : input.slug, str(first.title, 200));
  const tags = list(input.tags).map((t) => t.replace(/^#/, ''));

  const clash = await env.DB.prepare('SELECT id FROM posts WHERE folder_id = ?1 AND slug = ?2 AND id != ?3').bind(folder.id, slug, id ?? 0).first();
  if (clash) throw new Bad('같은 폴더에 같은 주소(slug)의 글이 있습니다');

  const rendered = await Promise.all(texts.map(async ({ lang, t }) => ({ lang, t: t!, r: await renderMarkdown(String(t!.body ?? ''), { media: mediaFor(folder.slug) }) })));
  const stmts = [];
  let postId = id;
  if (postId == null) {
    const row = await env.DB.prepare(`INSERT INTO posts (folder_id, slug, name, date, draft, tags) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id`)
      .bind(folder.id, slug, str(first.title, 200), date, input.draft ? 1 : 0, json(tags)).first<{ id: number }>();
    postId = row!.id;
  } else {
    stmts.push(env.DB.prepare(`UPDATE posts SET folder_id = ?1, slug = ?2, date = ?3, draft = ?4, tags = ?5, name = CASE WHEN name = '' THEN ?7 ELSE name END, updated_at = datetime('now') WHERE id = ?6`)
      .bind(folder.id, slug, date, input.draft ? 1 : 0, json(tags), postId, str(first.title, 200)));
  }
  // 비운 언어는 지움
  const keep = rendered.map((x) => x.lang);
  stmts.push(env.DB.prepare(`DELETE FROM post_texts WHERE post_id = ?1 AND lang NOT IN (${keep.map((l) => `'${l}'`).join(',')})`).bind(postId));
  for (const { lang, t, r } of rendered) {
    stmts.push(env.DB.prepare(`INSERT INTO post_texts (post_id, lang, title, description, body_md, body_html, headings, chars, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'))
      ON CONFLICT (post_id, lang) DO UPDATE SET title = excluded.title, description = excluded.description, body_md = excluded.body_md,
        body_html = excluded.body_html, headings = excluded.headings, chars = excluded.chars, updated_at = excluded.updated_at`)
      .bind(postId, lang, str(t.title, 200), opt(t.description, 400), String(t.body ?? ''), r.html, json(r.headings), r.chars));
  }
  // 반영했으니 임시본은 지움
  stmts.push(env.DB.prepare('DELETE FROM post_drafts WHERE post_id = ?1').bind(postId));
  await env.DB.batch(stmts);
  return { id: postId!, slug, folder: folder.slug };
}

export type DraftData = {
  folderId: number; date: string; slug: string; tags: string[]; draft: boolean;
  texts: Partial<Record<Lang, { title?: string; description?: string; body?: string }>>;
};

export async function getPost(id: number) {
  // 글 · 본문 · 임시본을 한 번에 (D1 왕복 1번)
  const [post, texts, draft] = await env.DB.batch<any>([
    env.DB.prepare('SELECT p.*, f.slug AS folder_slug FROM posts p LEFT JOIN folders f ON f.id = p.folder_id WHERE p.id = ?1').bind(id),
    env.DB.prepare('SELECT lang, title, description, body_md FROM post_texts WHERE post_id = ?1').bind(id),
    env.DB.prepare('SELECT data, updated_at FROM post_drafts WHERE post_id = ?1').bind(id)
  ]);
  const p = post.results[0];
  if (!p) return null;
  const published = {
    folderId: p.folder_id as number, slug: p.slug as string, date: p.date as string, draft: !!p.draft, tags: JSON.parse(p.tags) as string[],
    texts: Object.fromEntries(texts.results.map((r: any) => [r.lang, { title: r.title, description: r.description ?? '', body: r.body_md }])) as DraftData['texts']
  };
  const d = draft.results[0];
  return {
    id: p.id as number,
    // 쓰던 임시본이 있으면 그걸 열고, 반영된 글과 다르다고 표시
    ...(d ? (JSON.parse(d.data) as DraftData) : published),
    pending: !!d, savedAt: (d?.updated_at ?? p.updated_at) as string,
    everPublished: texts.results.length > 0, publicNow: texts.results.length > 0 && !p.draft,
    folderSlug: (p.folder_slug ?? '') as string,
    publishedSlug: p.slug as string,
    backlinks: await backlinks(id, [p.name, ...texts.results.map((r: any) => r.title)])
  };
}

/** 이 글을 [[…]] 로 가리키는 다른 글 */
async function backlinks(id: number, names: (string | null)[]) {
  const terms = [...new Set(names.filter((n): n is string => !!n && !!n.trim()))].slice(0, 4);
  if (!terms.length) return [];
  // [[제목]] · [[제목|별칭]] · [[제목#소제목]]
  const cond = terms.flatMap((_, i) => [']', '|', '#'].map((end) => `instr(t.body_md, '[[' || ?${i + 2} || '${end}') > 0`)).join(' OR ');
  const { results } = await env.DB.prepare(`SELECT DISTINCT p.id, p.date,
      COALESCE((SELECT title FROM post_texts WHERE post_id = p.id AND lang = 'ko'), (SELECT title FROM post_texts WHERE post_id = p.id AND lang = 'ja')) AS title
    FROM post_texts t JOIN posts p ON p.id = t.post_id WHERE t.post_id != ?1 AND (${cond}) ORDER BY p.date DESC LIMIT 30`).bind(id, ...terms).all<any>();
  return results as { id: number; date: string; title: string }[];
}

/** '＋ 새 글': 빈 글을 바로 만들고 (비공개 · 임시 주소) 편집기로 */
export async function createPost(input: { folderId: number; date?: string }) {
  const folder = await env.DB.prepare('SELECT id FROM folders WHERE id = ?1').bind(Number(input.folderId)).first<{ id: number }>();
  if (!folder) throw new Bad('폴더를 골라 주세요');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date)) ? String(input.date) : new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const slug = `untitled-${Date.now().toString(36)}`;
  const row = await env.DB.prepare(`INSERT INTO posts (folder_id, slug, name, date, draft, tags) VALUES (?1, ?2, '', ?3, 1, '[]') RETURNING id`)
    .bind(folder.id, slug, date).first<{ id: number }>();
  return { id: row!.id, slug, folderId: folder.id, date };
}

/** 자동 저장: 임시본 한 줄만 고침 (HTML 변환 없음 → 가볍고, D1 쓰기 1줄) */
export async function saveDraft(id: number, input: DraftData) {
  const data: DraftData = {
    folderId: Number(input.folderId), date: str(input.date, 10), slug: str(input.slug, 120), tags: list(input.tags), draft: !!input.draft,
    texts: Object.fromEntries(LANGS.map((l) => [l, { title: str(input.texts?.[l]?.title, 200), description: str(input.texts?.[l]?.description, 400), body: raw(input.texts?.[l]?.body, 200000) }]))
  };
  // 글이 있는지 확인과 저장을 한 문장으로 (쓰는 동안 1.2초마다 불리므로 왕복 1번)
  const row = await env.DB.prepare(`INSERT INTO post_drafts (post_id, data, updated_at)
    SELECT ?1, ?2, datetime('now') WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?1)
    ON CONFLICT (post_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at RETURNING updated_at`).bind(id, json(data)).first<{ updated_at: string }>();
  if (!row) throw new Bad('없는 글입니다');
  return { savedAt: row.updated_at };
}

/** 임시본 버리기 → 반영된 글로 되돌림 */
export const dropDraft = (id: number) => env.DB.prepare('DELETE FROM post_drafts WHERE post_id = ?1').bind(id).run();

export const deletePost = (id: number) => env.DB.prepare('DELETE FROM posts WHERE id = ?1').bind(id).run();

/** 탐색기 목록: 임시본의 제목 · 폴더 · 날짜가 있으면 그걸로 */
export async function listPosts() {
  const { results } = await env.DB.prepare(`SELECT p.id, p.slug, p.draft,
      COALESCE(json_extract(d.data, '$.date'), p.date) AS date,
      COALESCE(json_extract(d.data, '$.folderId'), p.folder_id) AS folder_id,
      COALESCE(NULLIF(json_extract(d.data, '$.texts.ko.title'), ''), (SELECT title FROM post_texts WHERE post_id = p.id AND lang = 'ko')) AS ko,
      COALESCE(NULLIF(json_extract(d.data, '$.texts.ja.title'), ''), (SELECT title FROM post_texts WHERE post_id = p.id AND lang = 'ja')) AS ja,
      d.post_id IS NOT NULL AS pending,
      p.updated_at
    FROM posts p LEFT JOIN post_drafts d ON d.post_id = p.id ORDER BY date DESC, p.id DESC`).all<any>();
  return results as { id: number; slug: string; draft: number; date: string; folder_id: number; ko: string | null; ja: string | null; pending: number; updated_at: string }[];
}

// ── 폴더 · 프로젝트
export type FolderInput = {
  slug?: string; kind: 'project' | 'note'; cover?: string | null; langs: string[] | string;
  period?: string; state?: string; link?: string; featured?: number | string | null; private?: boolean;
  texts: Partial<Record<Lang, { title?: string; line?: string; role?: string; result?: string; intro?: string }>>;
};

export async function saveFolder(id: number | null, input: FolderInput) {
  const texts = LANGS.map((lang) => ({ lang, t: input.texts?.[lang] })).filter(({ t }) => t && str(t.title, 120));
  if (!texts.length) throw new Bad('폴더 이름(한국어나 일본어)을 써 주세요');
  const slug = slugOf(input.slug, str(texts[0].t!.title, 120));
  const clash = await env.DB.prepare('SELECT id FROM folders WHERE slug = ?1 AND id != ?2').bind(slug, id ?? 0).first();
  if (clash) throw new Bad('같은 주소(slug)의 폴더가 있습니다');
  if (['studio', 'api', 'auth', 'media', 'ja', 'blog', 'projects', 'portfolio', 'tags'].includes(slug)) throw new Bad('이 주소(slug)는 사이트에서 쓰고 있습니다');
  const kind = input.kind === 'project' ? 'project' : 'note';
  const featured = input.featured === '' || input.featured == null ? null : Number(input.featured);
  if (featured != null && !Number.isInteger(featured)) throw new Bad('대표 사례 순서는 숫자');
  const cover = input.cover ? str(input.cover, 300) : null;
  const vals = [slug, kind, cover, json(list(input.langs, 12)), opt(input.period, 60), opt(input.state, 60), opt(input.link, 300), featured, input.private ? 1 : 0] as const;

  let folderId = id;
  const stmts = [];
  if (folderId == null) {
    const row = await env.DB.prepare(`INSERT INTO folders (slug, kind, cover, langs, period, state, link, featured, private) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id`).bind(...vals).first<{ id: number }>();
    folderId = row!.id;
  } else {
    stmts.push(env.DB.prepare(`UPDATE folders SET slug = ?1, kind = ?2, cover = ?3, langs = ?4, period = ?5, state = ?6, link = ?7, featured = ?8, private = ?9, updated_at = datetime('now') WHERE id = ?10`).bind(...vals, folderId));
  }
  const keep = texts.map((x) => x.lang);
  stmts.push(env.DB.prepare(`DELETE FROM folder_texts WHERE folder_id = ?1 AND lang NOT IN (${keep.map((l) => `'${l}'`).join(',')})`).bind(folderId));
  for (const { lang, t } of texts) {
    const intro = String(t!.intro ?? '');
    const html = intro.trim() ? (await renderMarkdown(intro, { media: mediaFor(slug) })).html : '';
    stmts.push(env.DB.prepare(`INSERT INTO folder_texts (folder_id, lang, title, line, role, result, intro_md, intro_html) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
      ON CONFLICT (folder_id, lang) DO UPDATE SET title = excluded.title, line = excluded.line, role = excluded.role, result = excluded.result, intro_md = excluded.intro_md, intro_html = excluded.intro_html`)
      .bind(folderId, lang, str(t!.title, 120), opt(t!.line, 300), opt(t!.role, 120), opt(t!.result, 200), intro, html));
  }
  await env.DB.batch(stmts);
  return { id: folderId!, slug };
}

export async function getFolder(id: number) {
  const [folder, texts] = await env.DB.batch<any>([
    env.DB.prepare('SELECT * FROM folders WHERE id = ?1').bind(id),
    env.DB.prepare('SELECT * FROM folder_texts WHERE folder_id = ?1').bind(id)
  ]);
  const f = folder.results[0];
  if (!f) return null;
  const results = texts.results;
  return {
    id: f.id, slug: f.slug, kind: f.kind, cover: f.cover, langs: JSON.parse(f.langs) as string[], period: f.period ?? '', state: f.state ?? '', link: f.link ?? '', featured: f.featured ?? '', private: !!f.private,
    texts: Object.fromEntries(results.map((r: any) => [r.lang, { title: r.title, line: r.line ?? '', role: r.role ?? '', result: r.result ?? '', intro: r.intro_md }])) as FolderInput['texts']
  };
}

export async function deleteFolder(id: number) {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE folder_id = ?1').bind(id).first<{ n: number }>();
  if (n && n.n > 0) throw new Bad(`글이 ${n.n}편 있는 폴더는 지울 수 없습니다. 글을 먼저 옮기거나 지워 주세요`);
  await env.DB.prepare('DELETE FROM folders WHERE id = ?1').bind(id).run();
}

export async function listFolders() {
  const { results } = await env.DB.prepare(`SELECT f.id, f.slug, f.kind, f.featured, f.private,
      (SELECT title FROM folder_texts WHERE folder_id = f.id AND lang = 'ko') AS ko,
      (SELECT title FROM folder_texts WHERE folder_id = f.id AND lang = 'ja') AS ja,
      (SELECT COUNT(*) FROM posts WHERE folder_id = f.id) AS posts
    FROM folders f ORDER BY f.kind = 'project' DESC, f.featured IS NULL, f.featured, f.slug`).all<any>();
  return results;
}

// ── 프로필
const PROFILE_TEXT = ['name', 'role', 'headline', 'now', 'stack', 'goal'] as const;
export async function getProfile() {
  const { results } = await env.DB.prepare('SELECT lang, data FROM profile').all<{ lang: string; data: string }>();
  const m = new Map(results.map((r) => [r.lang, JSON.parse(r.data || '{}')]));
  return { common: m.get('') ?? {}, ko: m.get('ko') ?? {}, ja: m.get('ja') ?? {} };
}
export async function saveProfile(input: { common: any; ko: any; ja: any }) {
  const c = input.common ?? {};
  const focus = str(c.photoFocus, 20);
  if (focus && !/^\d{1,3}% \d{1,3}%$/.test(focus)) throw new Bad('얼굴 위치 형식이 틀립니다');
  const skills = list(c.skills, 60);
  const common = {
    photo: opt(c.photo, 300), photoFocus: focus || null, careerStart: ym(c.careerStart),
    email: opt(c.email, 200), github: opt(c.github, 300), skills, mainSkills: list(c.mainSkills, 60).filter((s) => skills.includes(s))
  };
  const text = (o: any) => Object.fromEntries(PROFILE_TEXT.map((k) => [k, opt(o?.[k], k === 'headline' ? 300 : 200)]));
  await env.DB.batch(([['', common], ['ko', text(input.ko)], ['ja', text(input.ja)]] as const).map(([lang, data]) =>
    env.DB.prepare('INSERT INTO profile (lang, data) VALUES (?1, ?2) ON CONFLICT (lang) DO UPDATE SET data = excluded.data').bind(lang, json(data))));
}

// ── 경력 (목록 전체를 한 번에 바꿈)
export type CareerInput = { from?: string; to?: string; texts: Partial<Record<Lang, { title?: string; desc?: string; when?: string }>> }[];
export async function getCareer() {
  const { results: items } = await env.DB.prepare('SELECT * FROM career ORDER BY sort').all<any>();
  const { results: texts } = await env.DB.prepare('SELECT * FROM career_texts').all<any>();
  return items.map((c) => ({
    from: c.from_ym ?? '', to: c.to_ym ?? '',
    texts: Object.fromEntries(texts.filter((t) => t.career_id === c.id).map((t) => [t.lang, { title: t.title, desc: t.desc ?? '', when: t.when_text ?? '' }]))
  })) as CareerInput;
}
export async function saveCareer(input: CareerInput) {
  if (!Array.isArray(input) || input.length > 60) throw new Bad('경력 목록이 이상합니다');
  const stmts = [env.DB.prepare('DELETE FROM career_texts'), env.DB.prepare('DELETE FROM career')];
  input.forEach((k, i) => {
    const texts = LANGS.map((lang) => ({ lang, t: k.texts?.[lang] })).filter(({ t }) => t && str(t.title, 200));
    if (!texts.length) throw new Bad(`${i + 1}번째 경력의 제목이 비었습니다`);
    const id = i + 1;
    stmts.push(env.DB.prepare('INSERT INTO career (id, from_ym, to_ym, sort) VALUES (?1, ?2, ?3, ?4)').bind(id, ym(k.from), ym(k.to), i));
    for (const { lang, t } of texts) stmts.push(env.DB.prepare('INSERT INTO career_texts (career_id, lang, title, desc, when_text) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, lang, str(t!.title, 200), opt(t!.desc, 300), opt(t!.when, 60)));
  });
  await env.DB.batch(stmts);
}

export const preview = (md: string, folderSlug = 'preview') => renderMarkdown(String(md ?? '').slice(0, 200000), { media: mediaFor(folderSlug) });
