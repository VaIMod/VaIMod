// VaIMod 状态查询 Worker（部署为 Pages 项目 vmrts 的 Functions）
// GET /api/status → 全量状态（页面与其它客户端）
import { collectStatus } from '../_lib/status-core.js';

export async function onRequestGet(ctx) {
  const snapshot = await collectStatus(ctx.env, { announcements: true, announcementLimit: 3 });
  return new Response(JSON.stringify(snapshot), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '600',
    },
  });
}
