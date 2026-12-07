// 옵시디언 볼트(content/) → D1 · R2 가져오기
//   node scripts/import-vault.mjs            로컬 흉내 D1 · R2 (npm run dev 용)
//   node scripts/import-vault.mjs --remote   실제 Cloudflare D1 · R2
// 규칙
//   content/<폴더>/index.md        폴더 · 프로젝트 정보 (index.ja.md = 일본어)
//   content/<폴더>/<글>.md         글 (<글>.ja.md = 같은 글의 일본어판)
//   content/_site/profile.md       프로필 (profile.ja.md = 일본어 글자)
//   content/_site/career.md        경력 (career.ja.md 의 같은 순서 항목 = 일본어)
//   _로 시작하는 폴더 · .obsidian 은 건너뜀. 같은 폴더의 그림은 R2로 올림
// 주의: 가져오기는 D1의 글 · 폴더 · 프로필 · 경력을 모두 지우고 다시 넣음
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { renderMarkdown } from '../src/lib/markdown.mjs';
import { slugify } from '../src/lib/slug.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONTENT = path.join(ROOT, 'content');
const OUT = path.join(ROOT, '.import');
const REMOTE = process.argv.includes('--remote');
const DRY = process.argv.includes('--dry');
const BUCKET = 'bbang-blog-media';
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

const q = (v) => (v === null || v === undefined || v === '' ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const qs = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`; // NOT NULL 글자 칸
const json = (v) => q(JSON.stringify(v ?? []));
const ym = (v) => {
  if (!v) return null;
  if (v instanceof Date) return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}`;
  const m = /^(\d{4})[-.](\d{1,2})/.exec(String(v));
  return m ? `${m[1]}-${m[2].padStart(2, '0')}` : null;
};
const day = (v) => {
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

async function readMd(file) {
  const raw = (await fs.readFile(file, 'utf8')).replace(/^﻿/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n?---\r?\n?([\s\S]*)$/.exec(raw);
  return m ? { data: parseYaml(m[1]) ?? {}, body: m[2] } : { data: {}, body: raw };
}
const exists = (f) => fs.access(f).then(() => true, () => false);

const sql = ['PRAGMA defer_foreign_keys = true;', 'DELETE FROM post_drafts;', 'DELETE FROM post_texts;', 'DELETE FROM posts;', 'DELETE FROM folder_texts;', 'DELETE FROM folders;', 'DELETE FROM career_texts;', 'DELETE FROM career;', 'DELETE FROM profile;'];
const uploads = []; // { key, file, type }
const upload = (key, file) => {
  const type = IMG[path.extname(file).toLowerCase()];
  if (!type) return null;
  if (!uploads.some((u) => u.key === key)) uploads.push({ key, file, type });
  return key;
};

// ── 폴더 · 글
const dirs = (await fs.readdir(CONTENT, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'));
let folderId = 0, postId = 0;
for (const dir of dirs) {
  const base = path.join(CONTENT, dir.name);
  const idx = (await exists(path.join(base, 'index.md'))) ? await readMd(path.join(base, 'index.md')) : { data: {}, body: '' };
  const idxJa = (await exists(path.join(base, 'index.ja.md'))) ? await readMd(path.join(base, 'index.ja.md')) : null;
  const d = idx.data;
  const fslug = d.slug ?? slugify(dir.name);
  const id = ++folderId;
  const mediaFor = (name) => `/media/${upload(`posts/${fslug}/${name}`, path.join(base, name)) ?? `posts/${fslug}/${encodeURIComponent(name)}`}`;
  const cover = d.cover ? upload(`folders/${fslug}/${path.basename(String(d.cover))}`, path.join(base, String(d.cover))) : null;
  sql.push(`INSERT INTO folders (id, slug, kind, cover, langs, period, state, link, featured) VALUES (${id}, ${q(fslug)}, ${q(d.kind === 'project' ? 'project' : 'note')}, ${q(cover)}, ${json(d.langs)}, ${q(d.period)}, ${q(d.state)}, ${q(d.link)}, ${q(d.featured)});`);
  for (const [lang, src] of [['ko', idx], ['ja', idxJa]]) {
    if (!src) continue;
    const t = lang === 'ko' ? src.data : { ...d, ...src.data };
    const intro = src.body.trim() ? await renderMarkdown(src.body, { media: mediaFor }) : { html: '' };
    sql.push(`INSERT INTO folder_texts (folder_id, lang, title, line, role, result, intro_md, intro_html) VALUES (${id}, '${lang}', ${q(t.title ?? dir.name)}, ${q(t.line)}, ${q(t.role)}, ${q(t.result)}, ${qs(src.body.trim())}, ${qs(intro.html)});`);
  }

  const files = (await fs.readdir(base, { recursive: true })).map(String).filter((f) => f.endsWith('.md') && !/(^|[\\/])index(\.ja)?\.md$/.test(f) && !/(^|[\\/])_/.test(f) && !f.endsWith('.ja.md'));
  for (const rel of files) {
    const file = path.join(base, rel);
    const ko = await readMd(file);
    if (!ko.data.date) { console.warn(`  건너뜀 (date 없음): ${dir.name}/${rel}`); continue; }
    const name = path.basename(rel, '.md');
    const jaFile = file.replace(/\.md$/, '.ja.md');
    const ja = (await exists(jaFile)) ? await readMd(jaFile) : null;
    const pid = ++postId;
    const pslug = ko.data.slug ?? slugify(name);
    sql.push(`INSERT INTO posts (id, folder_id, slug, name, date, draft, tags) VALUES (${pid}, ${id}, ${q(pslug)}, ${q(name)}, ${q(day(ko.data.date))}, ${ko.data.draft ? 1 : 0}, ${json(ko.data.tags)});`);
    for (const [lang, src] of [['ko', ko], ['ja', ja]]) {
      if (!src) continue;
      const r = await renderMarkdown(src.body, { media: mediaFor });
      sql.push(`INSERT INTO post_texts (post_id, lang, title, description, body_md, body_html, headings, chars) VALUES (${pid}, '${lang}', ${q(src.data.title ?? name)}, ${q(src.data.description)}, ${qs(src.body)}, ${qs(r.html)}, ${json(r.headings)}, ${r.chars});`);
    }
  }
}

// ── 프로필
const site = path.join(CONTENT, '_site');
if (await exists(path.join(site, 'profile.md'))) {
  const { data: p } = await readMd(path.join(site, 'profile.md'));
  const ja = (await exists(path.join(site, 'profile.ja.md'))) ? (await readMd(path.join(site, 'profile.ja.md'))).data : null;
  const skills = (p.skills ?? []).map((s) => (typeof s === 'string' ? s : s.name));
  const main = [...(p.mainSkills ?? []), ...(p.skills ?? []).filter((s) => typeof s === 'object' && s.main).map((s) => s.name)];
  const photo = p.photo ? upload(`profile/${path.basename(String(p.photo))}`, path.join(site, String(p.photo))) : null;
  const common = { photo, photoFocus: p.photoFocus, careerStart: ym(p.careerStart), email: p.email, github: p.github, skills, mainSkills: [...new Set(main)] };
  const text = (o) => ({ name: o.name, role: o.role, headline: o.headline, now: o.now, stack: o.stack, goal: o.goal });
  sql.push(`INSERT INTO profile (lang, data) VALUES ('', ${q(JSON.stringify(common))});`);
  sql.push(`INSERT INTO profile (lang, data) VALUES ('ko', ${q(JSON.stringify(text(p)))});`);
  if (ja) sql.push(`INSERT INTO profile (lang, data) VALUES ('ja', ${q(JSON.stringify(text(ja)))});`);
}

// ── 경력
if (await exists(path.join(site, 'career.md'))) {
  const items = (await readMd(path.join(site, 'career.md'))).data.career ?? [];
  const ja = (await exists(path.join(site, 'career.ja.md'))) ? (await readMd(path.join(site, 'career.ja.md'))).data.career ?? [] : [];
  items.forEach((k, i) => {
    const cid = i + 1;
    sql.push(`INSERT INTO career (id, from_ym, to_ym, sort) VALUES (${cid}, ${q(ym(k.from))}, ${q(ym(k.to))}, ${i});`);
    sql.push(`INSERT INTO career_texts (career_id, lang, title, desc, when_text) VALUES (${cid}, 'ko', ${q(k.title)}, ${q(k.desc)}, ${q(k.when)});`);
    const j = ja[i];
    if (j?.title) sql.push(`INSERT INTO career_texts (career_id, lang, title, desc, when_text) VALUES (${cid}, 'ja', ${q(j.title)}, ${q(j.desc)}, ${q(j.when)});`);
  });
}

// 실제로 있는 그림만 올림
const real = [];
for (const u of uploads) if (await exists(u.file)) real.push(u); else console.warn(`  그림 없음: ${path.relative(ROOT, u.file)}`);
for (const u of real) {
  const size = (await fs.stat(u.file)).size;
  sql.push(`INSERT OR REPLACE INTO media (key, type, size) VALUES (${q(u.key)}, ${q(u.type)}, ${size});`);
}

await fs.mkdir(OUT, { recursive: true });
const sqlFile = path.join(OUT, 'vault.sql');
await fs.writeFile(sqlFile, sql.join('\n') + '\n', 'utf8');
console.log(`폴더 ${folderId} · 글 ${postId} · 그림 ${real.length} → ${path.relative(ROOT, sqlFile)}`);
if (DRY) process.exit(0);

const where = REMOTE ? '--remote' : '--local';
const wrangler = (args) => execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', ...args], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
wrangler(['d1', 'migrations', 'apply', 'DB', where]);
wrangler(['d1', 'execute', 'DB', where, '--file', sqlFile, '--yes']);
for (const u of real) wrangler(['r2', 'object', 'put', `${BUCKET}/${u.key}`, '--file', u.file, '--content-type', u.type, where]);
console.log(`끝 — ${REMOTE ? '실제 Cloudflare' : '로컬 흉내'} D1 · R2`);
