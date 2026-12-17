/**
 * 解析 node --cpu-prof 产物：聚合 eval 代码（win.eval 的 URL 为空、行号 = 传入代码行号）
 * 与外部 js/jsdom 函数，输出 selfTime topN。可选 --tree 打印调用树。
 * 用法: node scripts/perf-parse.mjs <cpuprofile> [bundle.js] [topN] [--bundle-only]
 */
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const onlyBundle = process.argv.includes('--bundle-only');
const bundlePath = args[1] || 'dist-debug/VaIMod.user.js';
const topN = Number(args[2] || 30);
const prof = JSON.parse(readFileSync(args[0], 'utf8'));
const nodes = new Map(prof.nodes.map((n) => [n.id, n]));
const self = new Map();
for (let i = 0; i < prof.samples.length; i++) {
  const id = prof.samples[i];
  self.set(id, (self.get(id) || 0) + (prof.timeDeltas[i] || 0));
}
const bundle = readFileSync(bundlePath, 'utf8').split('\n');
const isEvalFrame = (cf) => !cf.url && cf.lineNumber >= 0 && cf.lineNumber < bundle.length + 10;
const agg = new Map();
let bundleTotal = 0;
for (const [id, us] of self) {
  const n = nodes.get(id);
  if (!n) continue;
  const cf = n.callFrame;
  const ev = isEvalFrame(cf);
  if (ev) bundleTotal += us;
  if (onlyBundle && !ev) continue;
  const key = ev
    ? `${cf.functionName || '(anon)'} @eval:${cf.lineNumber + 1}`
    : `${cf.functionName || '(anon)'} @ ${cf.url || 'native'}:${cf.lineNumber + 1}`;
  const cur = agg.get(key) || { us: 0, ev, line: cf.lineNumber + 1, url: cf.url || '' };
  cur.us += us;
  agg.set(key, cur);
}
const total = [...self.values()].reduce((a, b) => a + b, 0);
console.log(`total sampled: ${(total / 1000).toFixed(1)}ms | bundle(eval): ${(bundleTotal / 1000).toFixed(1)}ms`);
const rows = [...agg.entries()].sort((a, b) => b[1].us - a[1].us).slice(0, topN);
for (const [k, v] of rows) {
  const pct = ((v.us / total) * 100).toFixed(1);
  let snippet = '';
  if (v.ev && v.line > 0) snippet = ' | ' + (bundle[v.line - 1] || '').trim().slice(0, 120);
  console.log(`${(v.us / 1000).toFixed(1).padStart(8)}ms ${pct.padStart(5)}%  ${k}${snippet}`);
}
