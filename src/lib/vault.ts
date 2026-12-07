// D1 읽기: 폴더 · 글 · 프로필 · 경력. 요청마다 한 번 읽어 화면들이 같이 씀 (locals.vault)
// 고른 언어 글자가 없으면 다른 언어 글자로 채우고 textLang 으로 알려 줌
import { env } from 'cloudflare:workers';
import { type Lang, other, path } from './i18n';
import { parseYM, periodLabel, careerFactLabel, ymKey } from './period';
import { resolveWikilinks } from './markdown.mjs';

export type FolderData = {
  cover: string | null;     // /media/… 주소
  langs: string[];
  period?: string; role?: string; state?: string; line?: string; result?: string; link?: string;
  featured?: number;
};
export type Folder = { id: number; slug: string; title: string; kind: 'project' | 'note'; data: FolderData; textLang: Lang; url: string };
export type Post = {
  id: number; title: string; date: Date; tags: string[]; description?: string;
  folder: Folder; slug: string; name: string | null; url: string; no: string; minutes: number; textLang: Lang;
};

const media = (key?: string | null) => (key ? `/media/${key.split('/').map(encodeURIComponent).join('/')}` : null);
const arr = (s: string | null | undefined): string[] => { try { const v = JSON.parse(s ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const obj = (s: string | null | undefined): Record<string, any> => { try { return JSON.parse(s ?? '{}') ?? {}; } catch { return {}; } };
const byDateAsc = (a: Post, b: Post) => a.date.getTime() - b.date.getTime() || a.id - b.id;
export const fmtDate = (d: Date) => `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;

export async function loadVault(lang: Lang) {
  const o = other(lang);
  const db = env.DB;
  const [fr, pr, prof, car] = await db.batch([
    db.prepare(`SELECT f.*,
        COALESCE(a.title, b.title) AS title, COALESCE(a.line, b.line) AS line, COALESCE(a.role, b.role) AS role,
        COALESCE(a.result, b.result) AS result, CASE WHEN a.folder_id IS NULL THEN ?2 ELSE ?1 END AS text_lang
      FROM folders f
      LEFT JOIN folder_texts a ON a.folder_id = f.id AND a.lang = ?1
      LEFT JOIN folder_texts b ON b.folder_id = f.id AND b.lang = ?2`).bind(lang, o),
    db.prepare(`SELECT p.id, p.folder_id, p.slug, p.name, p.date, p.tags,
        COALESCE(a.title, b.title) AS title, COALESCE(a.description, b.description) AS description,
        COALESCE(a.chars, b.chars) AS chars, CASE WHEN a.post_id IS NULL THEN ?2 ELSE ?1 END AS text_lang
      FROM posts p
      LEFT JOIN post_texts a ON a.post_id = p.id AND a.lang = ?1
      LEFT JOIN post_texts b ON b.post_id = p.id AND b.lang = ?2
      WHERE p.draft = 0`).bind(lang, o),
    db.prepare(`SELECT lang, data FROM profile`),
    db.prepare(`SELECT c.id, c.from_ym, c.to_ym, c.sort,
        COALESCE(a.title, b.title) AS title, COALESCE(a.desc, b.desc) AS desc, COALESCE(a.when_text, b.when_text) AS when_text
      FROM career c
      LEFT JOIN career_texts a ON a.career_id = c.id AND a.lang = ?1
      LEFT JOIN career_texts b ON b.career_id = c.id AND b.lang = ?2
      ORDER BY c.sort`).bind(lang, o)
  ]);

  const folders: Folder[] = (fr.results as any[]).map((r) => ({
    id: r.id, slug: r.slug, title: r.title ?? r.slug, kind: r.kind, textLang: r.text_lang, url: path(`/${r.slug}/`, lang),
    data: {
      cover: media(r.cover), langs: arr(r.langs), period: r.period ?? undefined, state: r.state ?? undefined, link: r.link ?? undefined,
      role: r.role ?? undefined, line: r.line ?? undefined, result: r.result ?? undefined, featured: r.featured ?? undefined
    }
  }));
  const folderById = new Map(folders.map((f) => [f.id, f]));

  const posts: Post[] = (pr.results as any[]).filter((r) => folderById.has(r.folder_id) && r.title).map((r) => {
    const folder = folderById.get(r.folder_id)!;
    return {
      id: r.id, title: r.title, date: new Date(r.date + 'T00:00:00Z'), tags: arr(r.tags), description: r.description ?? undefined,
      folder, slug: r.slug, name: r.name, url: path(`/${folder.slug}/${r.slug}/`, lang), no: '',
      minutes: Math.max(1, Math.round((r.chars ?? 0) / 500)), textLang: r.text_lang
    };
  });
  for (const f of folders) posts.filter((p) => p.folder === f).sort(byDateAsc).forEach((p, i) => { p.no = '#' + String(i + 1).padStart(2, '0'); });

  const profRows = new Map((prof.results as any[]).map((r) => [r.lang, obj(r.data)]));
  const common = profRows.get('') ?? {};
  const text = { ...(profRows.get(o) ?? {}), ...Object.fromEntries(Object.entries(profRows.get(lang) ?? {}).filter(([, v]) => v)) };
  const profile = {
    name: text.name as string | undefined, role: text.role as string | undefined, headline: text.headline as string | undefined,
    now: text.now as string | undefined, stack: text.stack as string | undefined, goal: text.goal as string | undefined,
    photo: media(common.photo), photoFocus: common.photoFocus as string | undefined,
    careerStart: common.careerStart as string | undefined, email: common.email as string | undefined, github: common.github as string | undefined,
    skills: (common.skills ?? []) as string[], mainSkills: (common.mainSkills ?? []) as string[]
  };

  const career = (car.results as any[]).filter((r) => r.title).map((r) => {
    const per = periodLabel(r.from_ym, r.to_ym, lang);
    return {
      title: r.title as string, desc: (r.desc ?? undefined) as string | undefined,
      range: per?.range ?? r.when_text ?? '', length: per ? per.length : '', now: per?.current ?? false,
      from: r.from_ym as string | undefined, to: r.to_ym as string | undefined,
      sort: parseYM(r.from_ym) ? parseYM(r.from_ym)!.y * 12 + parseYM(r.from_ym)!.m : -1
    };
  }).sort((a, b) => Number(b.now) - Number(a.now) || b.sort - a.sort);

  const lastOf = (f: Folder) => Math.max(0, ...posts.filter((p) => p.folder === f).map((p) => p.date.getTime()));

  return {
    lang, folders, posts, profile, career,
    allPosts: () => [...posts].sort((a, b) => byDateAsc(b, a)),
    postsIn: (f: Folder) => posts.filter((p) => p.folder === f).sort(byDateAsc),
    allFolders: () => [...folders].sort((a, b) => lastOf(b) - lastOf(a)),
    projects: () => [...folders].filter((f) => f.kind === 'project').sort((a, b) => lastOf(b) - lastOf(a)),
    folderBySlug: (slug: string) => folders.find((f) => f.slug === slug),
    postBySlug: (folder: string, slug: string) => posts.find((p) => p.folder.slug === folder && p.slug === slug),

    /** 프로필 항목: 지금 · 주력 · 목표 · 경력(자동) */
    facts(labels: { now: string; stack: string; goal: string; career: string }) {
      const start = parseYM(profile.careerStart);
      return [
        profile.now ? { k: labels.now, v: profile.now, on: true } : null,
        profile.stack ? { k: labels.stack, v: profile.stack, on: false } : null,
        profile.goal ? { k: labels.goal, v: profile.goal, on: false } : null,
        start ? { k: labels.career, v: careerFactLabel(start, lang), on: false, since: ymKey(start) } : null
      ].filter(Boolean) as { k: string; v: string; on: boolean; since?: string }[];
    },
    skillList: () => profile.skills.map((name) => ({ name, main: profile.mainSkills.includes(name) })),

    /** [[링크]] 이름 → 주소 (파일 이름 · 제목 모두) */
    resolve(html: string) {
      const map = new Map<string, string>();
      for (const p of posts) { if (p.name) map.set(p.name.normalize('NFC'), p.url); map.set(p.title.normalize('NFC'), p.url); }
      return resolveWikilinks(html, (n: string) => map.get(n.normalize('NFC')) ?? null);
    }
  };
}
export type Vault = Awaited<ReturnType<typeof loadVault>>;

/** 글 본문 (고른 언어 → 없으면 다른 언어) */
export async function postBody(id: number, lang: Lang) {
  return env.DB.prepare(`SELECT lang, body_html, headings FROM post_texts WHERE post_id = ?1 ORDER BY lang = ?2 DESC LIMIT 1`)
    .bind(id, lang).first<{ lang: Lang; body_html: string; headings: string }>()
    .then((r) => r && { lang: r.lang, html: r.body_html, headings: arr(r.headings) as { depth: number; slug: string; text: string }[] });
}

/** 폴더 소개 (index.md 본문) */
export async function folderIntro(id: number, lang: Lang) {
  return env.DB.prepare(`SELECT intro_html FROM folder_texts WHERE folder_id = ?1 AND intro_html != '' ORDER BY lang = ?2 DESC LIMIT 1`)
    .bind(id, lang).first<{ intro_html: string }>().then((r) => r?.intro_html ?? '');
}
