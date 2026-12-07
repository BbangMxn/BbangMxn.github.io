import type { APIRoute } from 'astro';
import { logout } from '../../lib/auth';
// 다른 사이트가 몰래 로그아웃시키지 못하게 POST 만
export const POST: APIRoute = ({ request, url }) => (request.headers.get('origin') === url.origin ? logout() : new Response('허용되지 않은 요청', { status: 403 }));
