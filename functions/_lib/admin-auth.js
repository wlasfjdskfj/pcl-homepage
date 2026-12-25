// 后台登录失败限速（基于 D1，避免暴力破解耗尽 KV 每日写入配额）
// 规则：10 分钟窗口内失败满 5 次锁定 5 分钟；锁定期间连正确密码也暂不校验。
// D1 异常时失败放行（fail-open），不因限流组件故障把站长锁死在后台外。

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000;

let tableReady = false;

async function ensureLoginLimitTable(env) {
  if (tableReady || !env || !env.STATS_DB) return;
  await env.STATS_DB.prepare(
    "CREATE TABLE IF NOT EXISTS admin_login_limits (ip TEXT PRIMARY KEY, window_start INTEGER NOT NULL, fails INTEGER NOT NULL, locked_until INTEGER NOT NULL, updated_at INTEGER NOT NULL)"
  ).run();
  tableReady = true;
}

function cleanIp(ip) {
  return String(ip || "unknown").slice(0, 64);
}

async function getLoginLock(env, ip, now = Date.now()) {
  if (!env || !env.STATS_DB) return { locked: false, retryAfterSec: 0 };
  try {
    await ensureLoginLimitTable(env);
    const row = await env.STATS_DB.prepare(
      "SELECT locked_until FROM admin_login_limits WHERE ip = ?"
    ).bind(cleanIp(ip)).first();
    const lockedUntil = row ? Number(row.locked_until) || 0 : 0;
    if (lockedUntil > now) {
      return { locked: true, retryAfterSec: Math.max(1, Math.ceil((lockedUntil - now) / 1000)) };
    }
  } catch (e) {
    console.warn("[AdminAuth] 查询登录限速失败，本次放行：", e && e.message ? e.message : e);
  }
  return { locked: false, retryAfterSec: 0 };
}

async function recordLoginFailure(env, ip, now = Date.now()) {
  if (!env || !env.STATS_DB) return { fails: 0, locked: false, retryAfterSec: 0 };
  const key = cleanIp(ip);
  const bucketStart = Math.floor(now / LOGIN_WINDOW_MS) * LOGIN_WINDOW_MS;
  try {
    await ensureLoginLimitTable(env);
    const upsert = env.STATS_DB.prepare(
      "INSERT INTO admin_login_limits (ip, window_start, fails, locked_until, updated_at) VALUES (?, ?, 1, 0, ?) "
      + "ON CONFLICT(ip) DO UPDATE SET "
      + "fails = CASE WHEN window_start != excluded.window_start OR (locked_until > 0 AND locked_until <= ?) THEN 1 ELSE fails + 1 END, "
      + "window_start = excluded.window_start, updated_at = excluded.updated_at"
    ).bind(key, bucketStart, now, now);
    const applyLock = env.STATS_DB.prepare(
      "UPDATE admin_login_limits SET locked_until = CASE WHEN fails >= ? THEN ? ELSE 0 END WHERE ip = ?"
    ).bind(LOGIN_MAX_FAILURES, now + LOGIN_LOCK_MS, key);
    await env.STATS_DB.batch([upsert, applyLock]);

    const row = await env.STATS_DB.prepare(
      "SELECT fails, locked_until FROM admin_login_limits WHERE ip = ?"
    ).bind(key).first();
    const fails = row ? Number(row.fails) || 0 : 1;
    const lockedUntil = row ? Number(row.locked_until) || 0 : 0;
    const locked = lockedUntil > now;
    return {
      fails,
      locked,
      retryAfterSec: locked ? Math.max(1, Math.ceil((lockedUntil - now) / 1000)) : 0,
    };
  } catch (e) {
    console.warn("[AdminAuth] 记录登录失败次数失败：", e && e.message ? e.message : e);
    return { fails: 0, locked: false, retryAfterSec: 0 };
  }
}

async function clearLoginFailures(env, ip) {
  if (!env || !env.STATS_DB) return;
  try {
    await ensureLoginLimitTable(env);
    await env.STATS_DB.prepare("DELETE FROM admin_login_limits WHERE ip = ?").bind(cleanIp(ip)).run();
  } catch (e) { /* 清理失败不影响登录 */ }
}

function formatLoginLockMessage(retryAfterSec) {
  const sec = Math.max(1, Number(retryAfterSec) || 1);
  const mins = Math.ceil(sec / 60);
  return mins > 1
    ? "尝试次数过多，请约 " + mins + " 分钟后再试"
    : "尝试次数过多，请 " + sec + " 秒后再试";
}

export {
  LOGIN_WINDOW_MS, LOGIN_MAX_FAILURES, LOGIN_LOCK_MS,
  getLoginLock, recordLoginFailure, clearLoginFailures, formatLoginLockMessage,
};
