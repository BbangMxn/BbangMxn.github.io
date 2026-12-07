// GitHub 로그인 — 허락한 GitHub 계정(ALLOWED_GITHUB)만 글 관리에 들어옴
// 흐름: /auth/login → GitHub 로그인 · 허락 → /auth/callback → 서명한 쿠키(7일) → /studio
// 필요한 값 (wrangler): GITHUB_CLIENT_ID · ALLOWED_GITHUB (vars), GITHUB_CLIENT_SECRET · SESSION_SECRET (secret)
import { env } from 'cloudflare:workers';

export const COOKIE = 'bb_session';
const STATE = 'bb_oauth';
const WEEK = 7 * 24 * 60 * 60;

const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));

async function hmacKey() {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET 이 없거나 짧습니다 (32자 이상)');
  return crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function sign(payload: object) {
  const body = b64(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(body)));
  return `${body}.${b64(sig)}`;
}
async function verify<T>(token?: string): Promise<T | null> {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(), unb64(sig), enc.encode(body));
    return ok ? (JSON.parse(new TextDecoder().decode(unb64(body))) as T) : null;
  } catch { return null; }
}

const cookie = (name: string, value: string, maxAge: number, path = '/') =>
  `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (req: Request, name: string) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];
const allowed = () => String(env.ALLOWED_GITHUB ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** 로그인한 GitHub 아이디 (없으면 null) */
export async function currentUser(req: Request): Promise<string | null> {
  const s = await verify<{ login: string; exp: number }>(readCookie(req, COOKIE));
  if (!s || s.exp < Date.now() / 1000) return null;
  return allowed().includes(s.login.toLowerCase()) ? s.login : null;   // 허락 목록에서 빠지면 바로 막힘
}

/** /auth/login → GitHub 로 */
export async function startLogin(url: URL) {
  if (!env.GITHUB_CLIENT_ID) return new Response('GITHUB_CLIENT_ID 가 설정되지 않았습니다', { status: 500 });
  const next = safeNext(url.searchParams.get('next'));
  const state = b64(crypto.getRandomValues(new Uint8Array(24)));
  const gh = new URL('https://github.com/login/oauth/authorize');
  gh.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  gh.searchParams.set('redirect_uri', new URL('/auth/callback/', url).href);
  gh.searchParams.set('scope', 'read:user');
  gh.searchParams.set('state', state);
  gh.searchParams.set('allow_signup', 'false');
  const headers = new Headers({ location: gh.href, 'cache-control': 'no-store' });
  headers.append('set-cookie', cookie(STATE, await sign({ state, next, exp: Date.now() / 1000 + 600 }), 600, '/auth/'));
  return new Response(null, { status: 302, headers });
}

/** /auth/callback → 확인 후 쿠키 */
export async function finishLogin(req: Request, url: URL) {
  const saved = await verify<{ state: string; next: string; exp: number }>(readCookie(req, STATE));
  const code = url.searchParams.get('code');
  if (!saved || saved.exp < Date.now() / 1000 || saved.state !== url.searchParams.get('state') || !code) return deny('로그인 요청이 만료됐거나 맞지 않습니다. 다시 시도해 주세요.');

  const tok = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: new URL('/auth/callback/', url).href })
  }).then((r) => r.json() as Promise<{ access_token?: string }>);
  if (!tok.access_token) return deny('GitHub 확인에 실패했습니다.');

  const user = await fetch('https://api.github.com/user', {
    headers: { authorization: `Bearer ${tok.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'bbang-blog' }
  }).then((r) => r.json() as Promise<{ login?: string }>);
  if (!user.login || !allowed().includes(user.login.toLowerCase())) return deny('이 GitHub 계정은 글 관리 권한이 없습니다.');

  const headers = new Headers({ location: saved.next, 'cache-control': 'no-store' });
  headers.append('set-cookie', cookie(COOKIE, await sign({ login: user.login, exp: Math.floor(Date.now() / 1000) + WEEK }), WEEK));
  headers.append('set-cookie', cookie(STATE, '', 0, '/auth/'));
  return new Response(null, { status: 302, headers });
}

export function logout() {
  const headers = new Headers({ location: '/', 'cache-control': 'no-store' });
  headers.append('set-cookie', cookie(COOKIE, '', 0));
  return new Response(null, { status: 302, headers });
}

const safeNext = (n: string | null) => (n && /^\/studio(\/|$)/.test(n) ? n : '/studio/');
const deny = (msg: string) => new Response(msg, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
