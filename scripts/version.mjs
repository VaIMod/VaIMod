#!/usr/bin/env node
// VaIMod 自动版本号（aaa.bbb.ccc）
//
// 规则（与发布约定一致）：
//   - 每段最大 100：0..100 共 101 个取值；
//   - ccc 满 100 再 +1 → ccc=0，bbb+1；
//   - bbb 满 100 再 +1 → bbb=0，aaa+1。
// 例：1.0.0 → 1.0.1 → … → 1.0.100 → 1.1.0 → … → 1.100.100 → 2.0.0
//
// 自动递增：以 main 分支提交数为持久计数器（无需任何手动改版本号文件）。
//   VERSION_BASE_COMMIT_COUNT 是 1.0.0 纪念版所在提交的 git rev-list --count HEAD，
//   之后的每个提交自动得到下一个版本号；本次提交（计数=base）固定为 1.0.0。
// 也支持显式覆盖：环境变量 SCRIPT_VERSION 或命令行 `--from <version>`。

export const VERSION_BASE = '1.0.0';
export const VERSION_BASE_COMMIT_COUNT = 96;

const RE = /^v?(\d+)\.(\d+)\.(\d+)$/;

export function parseVersion(s) {
  const m = RE.exec(String(s || '').trim());
  if (!m) throw new Error(`版本号格式非法（应为 aaa.bbb.ccc）: ${s}`);
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  if (![a, b, c].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100)) {
    throw new Error(`版本段必须在 0..100 之间: ${s}`);
  }
  return { a, b, c };
}

export function formatVersion(p) {
  return `${p.a}.${p.b}.${p.c}`;
}

/** 在 version 基础上前进 steps（默认 1），带 100 进位规则 */
export function bumpVersion(version, steps = 1) {
  const v = parseVersion(version);
  let total = v.c + Math.max(0, Math.trunc(steps));
  const carryB = Math.floor(total / 101);
  total = total % 101;
  let bTotal = v.b + carryB;
  const carryA = Math.floor(bTotal / 101);
  bTotal = bTotal % 101;
  return formatVersion({ a: v.a + carryA, b: bTotal, c: total });
}

/** 本次提交的版本：基于提交计数相对基线的偏移自动递增 */
export function versionForCommitCount(count) {
  const diff = Number(count) - VERSION_BASE_COMMIT_COUNT;
  if (!Number.isFinite(diff)) throw new Error('提交计数非法');
  return bumpVersion(VERSION_BASE, Math.max(0, diff));
}

// CLI
const isCli = process.argv[1] && /version\.mjs$/i.test(process.argv[1].replace(/\\/g, '/'));
if (isCli) {
  const argv = process.argv.slice(2);
  const flagValue = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (argv.includes('--next')) {
    console.log(bumpVersion(flagValue('--from') || VERSION_BASE, 1));
  } else if (argv.includes('--from-count')) {
    console.log(versionForCommitCount(Number(flagValue('--from-count'))));
  } else if (argv.includes('--bump')) {
    console.log(bumpVersion(flagValue('--bump'), Number(flagValue('--steps') || 1)));
  } else {
    console.log(VERSION_BASE);
  }
}
