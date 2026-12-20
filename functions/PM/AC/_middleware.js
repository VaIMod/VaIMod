import { getAuth } from '../../_lib/auth.js';
import { resolvePermissions, can } from '../../_lib/permissions.js';

// 内置管理员角色兜底（v65：优先按 RBAC 权限 admin.access 判定，
// 这样被分配了含 admin.access 的自定义身份组的普通账户也能进入管理后台）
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
  let allow = false;
  if (auth && auth.user && !auth.user.banned) {
    try {
      const grant = await resolvePermissions(env, auth.user);
      allow = can(grant, 'admin.access');
    } catch {
      allow = ADMIN_ROLES.has(auth.user.role);
    }
  }
  if (!allow) {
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
