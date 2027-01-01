// 모든 요청의 입구
// 1) /ja/… → 같은 화면을 일본어로 (locals.lang)
// 2) /studio · /api/studio → GitHub 로그인 확인 (개발 서버에서는 건너뜀)
// 3) 로그인한 주인이면 비공개 글 · 폴더도 보여 줌 (locals.user). PRIVATE_SITE=1 이면 블로그 전체가 로그인해야 열림
// 4) 화면이 쓸 D1 데이터는 처음 쓸 때 한 번만 읽음 (locals.vault())
import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { splitLang } from './lib/i18n';
import { loadVault, type Vault } from './lib/vault';
import { currentUser } from './lib/auth';

const STUDIO = /^\/(studio|api\/studio)(\/|$)/;

export const onRequest = defineMiddleware(async (ctx, next) => {
  const url = ctx.url;
  const login = () => ctx.redirect(`/auth/login/?next=${encodeURIComponent(url.pathname)}`, 302);

  if (STUDIO.test(url.pathname)) {
    const user = import.meta.env.DEV ? 'local' : await currentUser(ctx.request);
    if (!user) {
      if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: '로그인이 필요합니다' }), { status: 401, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      return login();
    }
    ctx.locals.user = user;
    ctx.locals.lang = 'ko';
    ctx.locals.path = url.pathname;
    let memo: Promise<Vault> | undefined;
    ctx.locals.vault = () => (memo ??= loadVault('ko', true));
    const res = await next();
    res.headers.set('cache-control', 'no-store');
    res.headers.set('x-robots-tag', 'noindex');
    return res;
  }

  const isAuth = /^\/auth(\/|$)/.test(url.pathname);
  const user = isAuth ? null : await currentUser(ctx.request);
  const closed = String(env.PRIVATE_SITE ?? '') === '1';
  if (closed && !user && !isAuth) return login();
  // ?as=visitor: 주인이 방문자에게 보이는 모습을 확인
  const owner = !!user && url.searchParams.get('as') !== 'visitor';
  if (owner) ctx.locals.user = user;

  const { lang, rest } = splitLang(url.pathname);
  ctx.locals.lang = lang;
  ctx.locals.path = url.pathname;
  let memo: Promise<Vault> | undefined;
  ctx.locals.vault = () => (memo ??= loadVault(lang, owner));

  const res = lang === 'ja' ? await next(rest + url.search) : await next();
  res.headers.set('x-content-type-options', 'nosniff');
  res.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  // 주인이 본 화면이 중간 저장소나 검색에 남지 않게
  if (user) res.headers.set('cache-control', 'private, no-store');
  if (user || closed) res.headers.set('x-robots-tag', 'noindex');
  return res;
});
