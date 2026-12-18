import { getAuth } from '../../_lib/auth.js';

const ADMIN_ROLES = new Set(['admin', 'super_admin', 'security_admin']);

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();

  let auth = null;
  try {
    auth = await getAuth(env, request);
  } catch {
    auth = null;
  }
  if (!auth || !auth.user || !ADMIN_ROLES.has(auth.user.role) || auth.user.banned) {
    const target = new URL('/PM/', url);
    target.hash = 'login';
    return new Response(null, {
      status: 302,
      headers: {
        Location: target.toString(),
        'Cache-Control': 'no-store',
      },
    });
  }

  const res = await next();
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'private, no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
