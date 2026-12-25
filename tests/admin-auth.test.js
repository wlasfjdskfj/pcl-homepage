import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOGIN_WINDOW_MS, LOGIN_LOCK_MS,
  getLoginLock, recordLoginFailure, clearLoginFailures,
} from '../functions/_lib/admin-auth.js';
import { onRequest as adminOnRequest } from '../functions/admin.js';
import { FakeD1, FakeKV } from './helpers.js';

const ADMIN_URL = 'https://example.test/admin';

function postRequest(body, { ip = '1.1.1.1', cookie = '' } = {}) {
  const headers = { 'content-type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip };
  if (cookie) headers.Cookie = cookie;
  return new Request(ADMIN_URL, { method: 'POST', headers, body: new URLSearchParams(body).toString() });
}

test('登录失败满 5 次锁 5 分钟，锁到期后失败计数重新计算', async () => {
  const env = { STATS_DB: new FakeD1() };
  const base = 1800000000000;
  for (let i = 1; i <= 4; i++) {
    const r = await recordLoginFailure(env, '2.2.2.2', base + i * 1000);
    assert.equal(r.locked, false);
    assert.equal(r.fails, i);
  }
  const fifth = await recordLoginFailure(env, '2.2.2.2', base + 5000);
  assert.equal(fifth.locked, true);
  assert.equal(fifth.retryAfterSec, 300);
  assert.equal((await getLoginLock(env, '2.2.2.2', base + 6000)).locked, true);
  assert.equal((await getLoginLock(env, '2.2.2.2', base + LOGIN_LOCK_MS + 6000)).locked, false);

  const afterExpiry = await recordLoginFailure(env, '2.2.2.2', base + LOGIN_LOCK_MS + 7000);
  assert.equal(afterExpiry.fails, 1);
  assert.equal(afterExpiry.locked, false);
  await clearLoginFailures(env, '2.2.2.2');
  assert.equal((await getLoginLock(env, '2.2.2.2', base)).locked, false);
});

test('admin 集成：防爆破锁定期间拒绝正确密码，解锁后正常登录并清除计数', async () => {
  const db = new FakeD1();
  const env = { ADMIN_PASSWORD: 'correct-horse', STATS_DB: db, HOMEPAGE_KV: new FakeKV() };
  const base = Date.now();
  const realDateNow = Date.now;
  try {
    let now = base;
    Date.now = () => now;
    for (let i = 0; i < 4; i++) {
      const r = await adminOnRequest({ request: postRequest({ pwd: 'wrong' }), env });
      assert.equal(r.status, 401);
    }
    const fifth = await adminOnRequest({ request: postRequest({ pwd: 'wrong' }), env });
    assert.equal(fifth.status, 429);
    assert.ok(Number(fifth.headers.get('Retry-After')) > 0);

    const lockedCorrect = await adminOnRequest({ request: postRequest({ pwd: 'correct-horse' }), env });
    assert.equal(lockedCorrect.status, 429);
    assert.equal(db.sessions.size, 0, '锁定期间不能创建会话');

    now += LOGIN_LOCK_MS + 1000;
    const ok = await adminOnRequest({ request: postRequest({ pwd: 'correct-horse' }), env });
    assert.equal(ok.status, 302);
    assert.match(ok.headers.get('Set-Cookie') || '', /admin_session=/);
    assert.equal(db.sessions.size, 1);
    assert.equal(db.loginLimits.size, 0, '登录成功后应清除失败记录');
  } finally {
    Date.now = realDateNow;
  }
});

test('畸形 Cookie 不导致 500，按未登录页正常返回', async () => {
  const env = { ADMIN_PASSWORD: 'pw', STATS_DB: new FakeD1(), HOMEPAGE_KV: new FakeKV() };
  const r = await adminOnRequest({
    request: new Request(ADMIN_URL, { headers: { Cookie: 'admin_session=%E0%A4%A' } }),
    env,
  });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /管理员登录/);
});

test('KV 系统保护键在服务端强制拦截，普通自定义键可删', async () => {
  const db = new FakeD1();
  const kv = new FakeKV({ 'block:list': '{"1.1.1.1":1}', temp_key: 'abc' });
  const token = 'tokentest';
  db.sessions.set(token, Date.now() + 60000);
  const env = { ADMIN_PASSWORD: 'pw', STATS_DB: db, HOMEPAGE_KV: kv };
  const cookie = 'admin_session=' + token;

  const r1 = await adminOnRequest({
    request: postRequest({ action: 'kvdel', key: 'block:list', ajax: '1' }, { cookie }),
    env,
  });
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).ok, false);
  assert.equal(kv.data.get('block:list'), '{"1.1.1.1":1}');

  const r2 = await adminOnRequest({
    request: postRequest({ action: 'kvdel', key: 'temp_key' }, { cookie }),
    env,
  });
  assert.equal(r2.status, 302);
  assert.equal(kv.data.has('temp_key'), false);
});

test('登录内部异常不向前端泄露 D1 错误细节', async () => {
  const db = new FakeD1();
  db.failSessionInsert = new Error('SQLITE_PRIVATE_SCHEMA_DETAIL');
  const env = { ADMIN_PASSWORD: 'pw', STATS_DB: db, HOMEPAGE_KV: new FakeKV() };
  const r = await adminOnRequest({ request: postRequest({ pwd: 'pw' }, { ip: '8.8.4.4' }), env });
  assert.equal(r.status, 500);
  const text = await r.text();
  assert.ok(!text.includes('SQLITE_PRIVATE_SCHEMA_DETAIL'));
  assert.match(text, /登录服务暂时不可用/);
  assert.equal(LOGIN_WINDOW_MS, 10 * 60 * 1000);
});
