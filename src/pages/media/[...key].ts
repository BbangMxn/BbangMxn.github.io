// R2 파일 보내기: /media/<key>  (사진 · 첨부)
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isPublicMedia } from '../../lib/vault';

export const GET: APIRoute = async ({ params, request, locals }) => {
  const key = decodeURIComponent(params.key ?? '').replace(/\/$/, '');
  if (!key || key.includes('..')) return new Response('없음', { status: 404 });
  // 비공개 글 · 폴더의 사진은 주소를 알아도 주인만 (없는 파일과 같은 답)
  if (!locals.user && !(await isPublicMedia(key))) return new Response('없음', { status: 404 });
  const obj = await env.MEDIA.get(key, { onlyIf: request.headers, range: request.headers });
  if (!obj) return new Response('없음', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=86400');
  headers.set('x-content-type-options', 'nosniff');
  // 올린 파일이 페이지처럼 실행되지 않게
  headers.set('content-security-policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  headers.set('accept-ranges', 'bytes');
  const r = request.headers.has('range') ? (obj.range as { offset?: number; length?: number; suffix?: number } | undefined) : undefined;
  if (r) {
    const offset = r.suffix != null ? obj.size - r.suffix : (r.offset ?? 0);
    const length = r.suffix != null ? r.suffix : (r.length ?? obj.size - offset);
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers });
  }
  return new Response(obj.body, { status: 200, headers });
};
