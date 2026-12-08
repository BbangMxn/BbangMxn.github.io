// 검색 엔진용 주소 목록 — 두 언어 모두
import type { APIRoute } from 'astro';
import { loadVault } from '../lib/vault';
import { LANGS, path } from '../lib/i18n';

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL('https://blog.bbangmxn.com');
  const v = await loadVault('ko');
  const pages = ['/', '/blog/', '/projects/', '/portfolio/', ...v.folders.map((f) => `/${f.slug}/`), ...v.posts.map((p) => `/${p.folder.slug}/${p.slug}/`)];
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = pages.map((p) => `<url><loc>${esc(new URL(path(p, 'ko'), base).href)}</loc>${LANGS.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${esc(new URL(path(p, l), base).href)}"/>`).join('')}</url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${body.join('')}</urlset>`, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' }
  });
};
