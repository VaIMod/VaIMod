// 纯文本状态摘要：curl https://vmrts.pages.dev/api/status-text
import { collectPing, toText } from '../_lib/status-core.js';

export async function onRequestGet(ctx) {
  const snapshot = await collectPing(ctx.env);
  return new Response(toText(snapshot), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
