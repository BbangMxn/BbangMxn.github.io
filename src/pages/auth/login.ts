import type { APIRoute } from 'astro';
import { startLogin } from '../../lib/auth';
export const GET: APIRoute = ({ url }) => startLogin(url);
