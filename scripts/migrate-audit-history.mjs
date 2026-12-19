// 一次性运维脚本：把主库 vaimod-pm.audit_logs 的历史审计记录复制到独立审计库 vaimod-audit。
// 使用环境中的 wrangler 登录态 / CLOUDFLARE_API_TOKEN，仅在 CI（或本机已登录对应账号）执行。
// 幂等：按原 id 写入（INSERT OR IGNORE），可重复运行。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const WRANGLER = process.platform === 'win32' ? 'npx.cmd' : 'npx';
function d1(db, args) {
  return execFileSync(WRANGLER, ['wrangler', 'd1', 'execute', db, '--remote', '--yes', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
}
function sqlStr(v) {
  if (v === null || v === undefined) return 'NULL';
  return "'" + String(v).replace(/'/g, "''") + "'";
}

let total = 0;
let lastId = 0;
const CHUNK = 400;
const outFile = '.audit-history.sql';
fs.writeFileSync(outFile, '', 'utf8');
for (let guard = 0; guard < 1000; guard++) {
  const raw = d1('vaimod-pm', [
    '--json',
    '--command',
    `SELECT id, actor_id, action, target_type, target_id, detail, ip_hash, created_at FROM audit_logs WHERE id > ${lastId} ORDER BY id ASC LIMIT ${CHUNK}`,
  ]);
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('unexpected wrangler output: ' + raw.slice(0, 300));
  const parsed = JSON.parse(raw.slice(start, end + 1));
  const rows = (parsed[0] && parsed[0].results) || [];
  if (!rows.length) break;
  const values = rows
    .map((r) => `(${Number(r.id)}, ${sqlStr(r.actor_id)}, ${sqlStr(r.action)}, ${sqlStr(r.target_type)}, ${sqlStr(r.target_id)}, ${sqlStr(r.detail)}, ${sqlStr(r.ip_hash)}, ${Number(r.created_at)})`)
    .join(',\n');
  const sql = `INSERT OR IGNORE INTO audit_logs (id, actor_id, action, target_type, target_id, detail, ip_hash, created_at) VALUES\n${values};\n`;
  fs.appendFileSync(outFile, sql, 'utf8');
  total += rows.length;
  lastId = Number(rows[rows.length - 1].id);
  console.log(`exported ${rows.length} rows, lastId=${lastId}, total=${total}`);
  if (rows.length < CHUNK) break;
}
if (total > 0 && fs.statSync(outFile).size > 0) {
  d1('vaimod-audit', ['--file', outFile]);
  console.log('imported rows to vaimod-audit:', total);
}
console.log('audit history copy done, total rows:', total);
