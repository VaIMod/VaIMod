// Pages Functions API 路由分发（/PM/api/*）
import { ApiError, fail, json, SECURITY_HEADERS, corsHeadersFor, isAdminOrigin, getBearerToken } from './http.js';
import * as authRoutes from './routes/auth.js';
import * as pluginRoutes from './routes/plugins.js';
import * as adminRoutes from './routes/admin.js';
import * as rbacRoutes from './routes/rbac.js';
import * as moduleRoutes from './routes/modules.js';
import * as userModuleRoutes from './routes/user-modules.js';
import * as publicApiRoutes from './routes/public-api.js';

function withHeaders(res, cors) {
  if (!(res instanceof Response)) return res;
  const h = res.headers;
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!h.has(k)) h.set(k, v);
  }
  if (cors) {
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
  }
  if (!h.has('X-PM-Api')) h.set('X-PM-Api', '1');
  return res;
}

function methodNotAllowed() {
  return json({ ok: false, error: '方法不允许', code: 'METHOD_NOT_ALLOWED' }, 405, {
    Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  });
}

export async function handleApi(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  const cors = corsHeadersFor(request, env);

  // 独立管理后台来源（vmacp.pages.dev）：除登录/注册与公开 meta 外，所有接口（含 GET 读取）都必须携带 Bearer 令牌，
  // 不依赖 Cookie，避免跨站携带凭证读取管理数据。
  if (method !== 'OPTIONS' && isAdminOrigin(request.headers.get('Origin') || '', env)) {
    const cleanPath = url.pathname.replace(/\/+$/, '');
    const isPublicPath = /^\/PM\/api\/(meta|auth\/(login|register))$/i.test(cleanPath);
    if (!isPublicPath && !getBearerToken(request)) {
      return withHeaders(fail(403, '管理后台请求缺少访问令牌', 'TOKEN_REQUIRED'), cors);
    }
  }

  if (method === 'OPTIONS') {
    if (cors) {
      return new Response(null, { status: 204, headers: { ...cors, ...SECURITY_HEADERS } });
    }
    return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS } });
  }

  try {
    const tail = url.pathname.replace(/^\/PM\/api\/?/i, '');
    const seg = tail
      .split('/')
      .filter(Boolean)
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          throw new ApiError(400, '路径编码非法', 'BAD_PATH');
        }
      });
    ctx.url = url;
    let res;

    if (seg.length === 0) {
      res = json({ ok: true, service: 'vaimod-pm', version: '1.0.0' });
    } else if (seg[0] === 'meta' && seg.length === 1) {
      if (method !== 'GET') return methodNotAllowed();
      res = await pluginRoutes.meta(ctx);
    } else if (seg[0] === 'auth') {
      if (seg[1] === 'register' && seg.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.register(ctx);
      } else if (seg[1] === 'login' && seg.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.login(ctx);
      } else if (seg[1] === 'logout' && seg.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.logout(ctx);
      } else if (seg[1] === 'me' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await authRoutes.me(ctx);
      } else if (seg[1] === 'profile' && seg.length === 2) {
        if (method !== 'PATCH') return methodNotAllowed();
        res = await authRoutes.updateProfile(ctx);
      } else if (seg[1] === 'password' && seg.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.changePassword(ctx);
      } else if (seg[1] === 'sessions' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await authRoutes.listSessions(ctx);
      } else if (seg[1] === 'sessions' && seg[2] === 'revoke' && seg.length === 3) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.revokeSessions(ctx);
      } else if (seg[1] === 'device' && seg[2] === 'code' && seg.length === 3) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.deviceCode(ctx);
      } else if (seg[1] === 'device' && seg[2] === 'token' && seg.length === 3) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.deviceToken(ctx);
      } else if (seg[1] === 'device' && seg[2] === 'approve' && seg.length === 3) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.deviceApprove(ctx);
      } else if (seg[1] === 'bridge' && seg.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.bridgeCreate(ctx);
      } else if (seg[1] === 'bridge' && seg[2] === 'exchange' && seg.length === 3) {
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.bridgeExchange(ctx);
      } else if (seg[1] === 'bridge-exchange' && seg.length === 2) {
        // 兼容旧版前端缓存（曾误写为 /auth/bridge-exchange）
        if (method !== 'POST') return methodNotAllowed();
        res = await authRoutes.bridgeExchange(ctx);
      } else {
        res = fail(404, '接口不存在', 'NOT_FOUND');
      }
    } else if (seg[0] === 'v1') {
      res = await publicApiRoutes.handlePublicApi(ctx, seg.slice(1), method);
    } else if (seg[0] === 'uc') {
      if (seg.length < 2) return fail(404, '接口不存在', 'NOT_FOUND');
      res = await userModuleRoutes.handleUserModules(ctx, seg.slice(1), method);
    } else if (seg[0] === 'announcements' && seg.length === 1) {
      if (method !== 'GET') return methodNotAllowed();
      res = await pluginRoutes.listAnnouncementsPublic(ctx);
    } else if (seg[0] === 'banners' && seg.length === 1) {
      if (method !== 'GET') return methodNotAllowed();
      res = await pluginRoutes.listBannersPublic(ctx);
    } else if (seg[0] === 'plugins') {
      if (seg.length === 1) {
        if (method !== 'GET') return methodNotAllowed();
        res = await pluginRoutes.listPlugins(ctx);
      } else if (seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await pluginRoutes.pluginDetail(ctx, seg[1]);
      } else if (seg.length === 3 && (seg[2] === 'plugin.js' || seg[2] === 'download')) {
        if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed();
        res = await pluginRoutes.pluginDownload(ctx, seg[1], ctx.waitUntil ? ctx.waitUntil.bind(ctx) : null);
      } else if (seg.length === 3 && seg[2] === 'reviews') {
        if (method === 'GET') res = await pluginRoutes.listReviews(ctx, seg[1]);
        else if (method === 'POST') res = await pluginRoutes.submitReview(ctx, seg[1]);
        else return methodNotAllowed();
      } else if (seg.length === 4 && seg[2] === 'reviews' && seg[3] === 'mine') {
        if (method !== 'DELETE') return methodNotAllowed();
        res = await pluginRoutes.deleteMyReview(ctx, seg[1]);
      } else {
        res = fail(404, '接口不存在', 'NOT_FOUND');
      }
    } else if (seg[0] === 'reviews' && seg.length === 3 && seg[2] === 'reply') {
      if (method !== 'POST') return methodNotAllowed();
      res = await pluginRoutes.replyReview(ctx, seg[1]);
    } else if (seg[0] === 'media' && seg.length === 2) {
      if (method !== 'GET') return methodNotAllowed();
      res = await pluginRoutes.getMedia(ctx, seg[1]);
    } else if (seg[0] === 'profile' && seg.length === 2) {
      if (method !== 'GET') return methodNotAllowed();
      res = await pluginRoutes.publicProfile(ctx, seg[1]);
    } else if (seg[0] === 'dev' && seg[1] === 'media') {
      if (seg.length === 2) {
        if (method === 'GET') res = await pluginRoutes.devListMedia(ctx);
        else if (method === 'POST') res = await pluginRoutes.devUploadMedia(ctx);
        else return methodNotAllowed();
      } else if (seg.length === 3) {
        if (method !== 'DELETE') return methodNotAllowed();
        res = await pluginRoutes.devDeleteMedia(ctx, seg[2]);
      } else {
        res = fail(404, '接口不存在', 'NOT_FOUND');
      }
    } else if (seg[0] === 'dev' && seg[1] === 'plugins') {
      if (seg.length === 2) {
        if (method === 'GET') res = await pluginRoutes.devList(ctx);
        else if (method === 'POST') res = await pluginRoutes.devCreate(ctx);
        else return methodNotAllowed();
      } else if (seg.length === 4 && seg[3] === 'unpublish') {
        if (method !== 'POST') return methodNotAllowed();
        res = await pluginRoutes.devUnpublish(ctx, seg[2]);
      } else if (seg.length === 4 && seg[3] === 'resubmit') {
        if (method !== 'POST') return methodNotAllowed();
        res = await pluginRoutes.devResubmit(ctx, seg[2]);
      } else if (seg.length === 3) {
        if (method === 'PUT') res = await pluginRoutes.devUpdate(ctx, seg[2]);
        else if (method === 'DELETE') res = await pluginRoutes.devDelete(ctx, seg[2]);
        else return methodNotAllowed();
      } else {
        res = fail(404, '接口不存在', 'NOT_FOUND');
      }
    } else if (seg[0] === 'admin') {
      if (seg[1] === 'permissions' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await rbacRoutes.catalog(ctx);
      } else if (seg[1] === 'dev-store' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await rbacRoutes.devStoreRoute(ctx);
      } else if (seg[1] === 'role-groups') {
        // 身份组 / 权限组（v65）——固定子路径优先于 :id
        if (seg.length === 2) {
          if (method === 'GET') res = await rbacRoutes.listGroupsRoute(ctx);
          else if (method === 'POST') res = await rbacRoutes.createGroupRoute(ctx);
          else return methodNotAllowed();
        } else if (seg.length === 3 && seg[2] === 'export') {
          if (method !== 'GET') return methodNotAllowed();
          res = await rbacRoutes.exportGroupsRoute(ctx);
        } else if (seg.length === 3 && seg[2] === 'import') {
          if (method !== 'POST') return methodNotAllowed();
          res = await rbacRoutes.importGroupsRoute(ctx);
        } else if (seg.length === 3 && seg[2] === 'events') {
          if (method !== 'GET') return methodNotAllowed();
          res = await rbacRoutes.eventsRoute(ctx);
        } else if (seg.length === 3 && seg[2] === 'codes') {
          if (method !== 'GET') return methodNotAllowed();
          res = await rbacRoutes.listCodesRoute(ctx);
        } else if (seg.length === 4 && seg[2] === 'codes' && seg[3] === 'redeem') {
          if (method !== 'POST') return methodNotAllowed();
          res = await rbacRoutes.redeemCodeRoute(ctx);
        } else if (seg.length === 4 && seg[2] === 'codes') {
          if (method !== 'DELETE') return methodNotAllowed();
          res = await rbacRoutes.revokeCodeRoute(ctx, seg[3]);
        } else if (seg.length === 3) {
          if (method === 'GET') res = await rbacRoutes.getGroupRoute(ctx, seg[2]);
          else if (method === 'PATCH' || method === 'PUT') res = await rbacRoutes.updateGroupRoute(ctx, seg[2]);
          else if (method === 'DELETE') res = await rbacRoutes.deleteGroupRoute(ctx, seg[2]);
          else return methodNotAllowed();
        } else if (seg.length === 4 && seg[3] === 'copy') {
          if (method !== 'POST') return methodNotAllowed();
          res = await rbacRoutes.copyGroupRoute(ctx, seg[2]);
        } else if (seg.length === 4 && seg[3] === 'members') {
          if (method === 'GET') res = await rbacRoutes.listMembersRoute(ctx, seg[2]);
          else if (method === 'POST') res = await rbacRoutes.assignMemberRoute(ctx, seg[2]);
          else return methodNotAllowed();
        } else if (seg.length === 5 && seg[3] === 'members' && seg[4] === 'bulk') {
          if (method !== 'POST') return methodNotAllowed();
          res = await rbacRoutes.bulkAssignMemberRoute(ctx, seg[2]);
        } else if (seg.length === 5 && seg[3] === 'members') {
          if (method !== 'DELETE') return methodNotAllowed();
          res = await rbacRoutes.unassignMemberRoute(ctx, seg[2], seg[4]);
        } else if (seg.length === 4 && seg[3] === 'codes') {
          if (method !== 'POST') return methodNotAllowed();
          res = await rbacRoutes.createCodeRoute(ctx, seg[2]);
        } else {
          res = fail(404, '接口不存在', 'NOT_FOUND');
        }
      } else if (seg[1] === 'users' && seg.length === 4 && seg[3] === 'grants') {
        if (method !== 'GET') return methodNotAllowed();
        res = await rbacRoutes.userGrantsRoute(ctx, seg[2]);
      } else if (seg[1] === 'users' && seg.length === 4 && seg[3] === 'overrides') {
        if (method === 'PUT' || method === 'POST') res = await rbacRoutes.setUserOverridesRoute(ctx, seg[2]);
        else if (method === 'DELETE') res = await rbacRoutes.clearUserOverridesRoute(ctx, seg[2]);
        else return methodNotAllowed();
      } else if (seg[1] === 'modules' && seg.length >= 3) {
        // v67 扩展模块：文档 / 社区 / 积分 / 通知 / 工单 / 开放平台 / 开发者 / 分析 / 系统运维
        res = await moduleRoutes.handleModules(ctx, seg.slice(2), method);
      } else if (seg[1] === 'overview' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await adminRoutes.overview(ctx);
      } else if (seg[1] === 'plugins' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await adminRoutes.listPlugins(ctx);
      } else if (seg[1] === 'plugins' && seg.length === 3 && seg[2] === 'batch') {
        if (method !== 'POST') return methodNotAllowed();
        res = await adminRoutes.batchPlugins(ctx);
      } else if (seg[1] === 'plugins' && seg.length === 3) {
        if (method === 'GET') res = await adminRoutes.getPlugin(ctx, seg[2]);
        else if (method === 'PATCH' || method === 'PUT') res = await adminRoutes.updatePlugin(ctx, seg[2]);
        else if (method === 'DELETE') res = await adminRoutes.deletePlugin(ctx, seg[2]);
        else return methodNotAllowed();
      } else if (seg[1] === 'plugins' && seg.length === 4 && seg[3] === 'review') {
        if (method !== 'POST') return methodNotAllowed();
        res = await adminRoutes.reviewPlugin(ctx, seg[2]);
      } else if (seg[1] === 'users' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await adminRoutes.listUsers(ctx);
      } else if (seg[1] === 'users' && seg.length === 4 && seg[3] === 'role') {
        if (method !== 'POST') return methodNotAllowed();
        res = await adminRoutes.setUserRole(ctx, seg[2]);
      } else if (seg[1] === 'users' && seg.length === 4 && seg[3] === 'ban') {
        if (method !== 'POST') return methodNotAllowed();
        res = await adminRoutes.banUser(ctx, seg[2]);
      } else if (seg[1] === 'users' && seg.length === 4 && seg[3] === 'medals') {
        if (method !== 'POST') return methodNotAllowed();
        res = await adminRoutes.setUserMedals(ctx, seg[2]);
      } else if (seg[1] === 'medals' && seg.length === 2) {
        if (method === 'GET') res = await adminRoutes.listMedals(ctx);
        else if (method === 'POST') res = await adminRoutes.createMedal(ctx);
        else return methodNotAllowed();
      } else if (seg[1] === 'medals' && seg.length === 3) {
        if (method === 'PATCH' || method === 'PUT') res = await adminRoutes.updateMedal(ctx, seg[2]);
        else if (method === 'DELETE') res = await adminRoutes.deleteMedal(ctx, seg[2]);
        else return methodNotAllowed();
      } else if (seg[1] === 'reviews' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await adminRoutes.listReviews(ctx);
      } else if (seg[1] === 'reviews' && seg.length === 3) {
        if (method !== 'DELETE') return methodNotAllowed();
        res = await adminRoutes.deleteReview(ctx, seg[2]);
      } else if (seg[1] === 'media' && seg.length === 2) {
        if (method === 'GET') res = await adminRoutes.listMedia(ctx);
        else if (method === 'POST') res = await adminRoutes.uploadAdminMedia(ctx);
        else return methodNotAllowed();
      } else if (seg[1] === 'media' && seg.length === 3) {
        if (method !== 'DELETE') return methodNotAllowed();
        res = await adminRoutes.deleteMedia(ctx, seg[2]);
      } else if (seg[1] === 'banners' && seg.length === 2) {
        if (method === 'GET') res = await adminRoutes.listBanners(ctx);
        else if (method === 'POST') res = await adminRoutes.createBanner(ctx);
        else return methodNotAllowed();
      } else if (seg[1] === 'banners' && seg.length === 3) {
        if (method === 'PATCH' || method === 'PUT') res = await adminRoutes.updateBanner(ctx, seg[2]);
        else if (method === 'DELETE') res = await adminRoutes.deleteBanner(ctx, seg[2]);
        else return methodNotAllowed();
      } else if (seg[1] === 'announcements' && seg.length === 2) {
        if (method === 'GET') res = await adminRoutes.listAnnouncements(ctx);
        else if (method === 'POST') res = await adminRoutes.createAnnouncement(ctx);
        else return methodNotAllowed();
      } else if (seg[1] === 'announcements' && seg.length === 3) {
        if (method === 'PATCH' || method === 'PUT') res = await adminRoutes.updateAnnouncement(ctx, seg[2]);
        else if (method === 'DELETE') res = await adminRoutes.deleteAnnouncement(ctx, seg[2]);
        else return methodNotAllowed();
      } else if (seg[1] === 'settings' && seg[2] === 'security' && seg.length === 3) {
        if (method === 'GET') res = await adminRoutes.getSecuritySettings(ctx);
        else if (method === 'PUT' || method === 'PATCH' || method === 'POST') res = await adminRoutes.updateSecuritySettings(ctx);
        else return methodNotAllowed();
      } else if (seg[1] === 'audit' && seg.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        res = await adminRoutes.listAudit(ctx);
      } else {
        res = fail(404, '接口不存在', 'NOT_FOUND');
      }
    } else {
      res = fail(404, '接口不存在', 'NOT_FOUND');
    }
    return withHeaders(res, cors);
  } catch (err) {
    if (err instanceof ApiError) {
      return withHeaders(fail(err.status, err.message, err.code, err.details), cors);
    }
    console.error('[vaimod-pm] unhandled', err);
    return withHeaders(fail(500, '服务器内部错误，请稍后再试', 'INTERNAL'), cors);
  }
}
