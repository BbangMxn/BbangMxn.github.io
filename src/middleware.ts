// 모든 요청의 입구
// 1) /ja/… → 같은 화면을 일본어로 (locals.lang)
// 2) /studio · /api/studio → GitHub 로그인 확인 (개발 서버에서는 건너뜀)
// 3) 화면이 쓸 D1 데이터는 처음 쓸 때 한 번만 읽음 (locals.vault())
import { defineMiddleware } from 'astro:middleware';
import { splitLang } from './lib/i18n';
import { loadVault, type Vault } from './lib/vault';
import { currentUser } from './lib/auth';

const STUDIO = /^\/(studio|api\/studio)(\/|$)/;

export const onRequest = defineMiddleware(async (ctx, next) => {
  const url = ctx.url;

  if (STUDIO.test(url.pathname)) {
    const user = import.meta.env.DEV ? 'local' : await currentUser(ctx.request);
    if (!user) {
      if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: '로그인이 필요합니다' }), { status: 401, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      return ctx.redirect(`/auth/login/?next=${encodeURIComponent(url.pathname)}`, 302);
    }
    ctx.locals.user = user;
    ctx.locals.lang = 'ko';
    ctx.locals.path = url.pathname;
    let memo: Promise<Vault> | undefined;
    ctx.locals.vault = () => (memo ??= loadVault('ko'));
    const res = await next();
    res.headers.set('cache-control', 'no-store');
    res.headers.set('x-robots-tag', 'noindex');
    return res;
  }

  const { lang, rest } = splitLang(url.pathname);
  ctx.locals.lang = lang;
  ctx.locals.path = url.pathname;
  let memo: Promise<Vault> | undefined;
  ctx.locals.vault = () => (memo ??= loadVault(lang));

  const res = lang === 'ja' ? await next(rest + url.search) : await next();
  res.headers.set('x-content-type-options', 'nosniff');
  res.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  return res;
});
