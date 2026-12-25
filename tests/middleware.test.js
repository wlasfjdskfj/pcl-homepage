import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onRequest } from '../functions/_middleware.js';
import { clearKvLocalCache } from '../functions/_lib/kv.js';
import { FakeKV, jsonResp } from './helpers.js';

const ROOT = new URL('../', import.meta.url);
const CUSTOM_XAML = readFileSync(fileURLToPath(new URL('Custom.xaml', ROOT)), 'utf8');
const PANEL_XAML = readFileSync(fileURLToPath(new URL('panel.xaml', ROOT)), 'utf8');

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  clearKvLocalCache();
});

function makeEnv(kvData = {}) {
  const kv = new FakeKV(kvData);
  return {
    kv,
    env: {
      HOMEPAGE_KV: kv,
      APIHZ_ID: 'id', APIHZ_KEY: 'key',
      ASSETS: {
        async fetch(req) {
          const pathname = new URL(typeof req === 'string' ? req : (req.url || req.href)).pathname;
          const body = pathname === '/panel.xaml' ? PANEL_XAML : CUSTOM_XAML;
          return new Response(body, { status: 200 });
        },
      },
    },
  };
}

async function callMw(env, path, ip = '1.2.3.4') {
  const waits = [];
  const resp = await onRequest({
    request: new Request('https://example.test' + path, {
      headers: { 'User-Agent': 'PCL2/2.13.0', 'CF-Connecting-IP': ip },
    }),
    env,
    next: async () => new Response('next', { status: 200 }),
    waitUntil(p) { waits.push(p); },
  });
  await Promise.all(waits);
  return resp;
}

test('主页自定义文案含 $&、$\' 和引号时不会被 replace 展开或撑坏 XML', async () => {
  const { env, kv } = makeEnv({ quote_custom: "特价 $& 与 $' 以及 \"引号\"" });
  let weatherCalls = 0;
  globalThis.fetch = async () => {
    weatherCalls++;
    return jsonResp({ code: 200, weather1: '晴', name: '威海', nowinfo: { temperature: 8, windSpeed: 1 } });
  };

  const r1 = await callMw(env, '/Custom.xaml');
  const x1 = await r1.text();
  assert.equal(r1.status, 200);
  assert.ok(x1.includes("特价 $&amp; 与 $' 以及 &quot;引号&quot;"));
  assert.ok(!/__[A-Z][A-Z0-9_]*__/.test(x1), '页面不能残留未替换占位符');

  await callMw(env, '/Custom.xaml');
  assert.equal(weatherCalls, 1, '同一 IP 第二次刷新主页命中天气缓存');
  assert.equal(kv.getCalls.filter((k) => k === 'quote_custom').length, 1, '主页配置走 30s 实例内短缓存');
  assert.ok(!kv.getCalls.includes('server_cfg'), '已下线的 server_cfg 不应再在主页热路径读取');
});

test('圣诞节（字符串月份/日期）主页实际渲染出圣诞横幅', async () => {
  const fixedMs = Date.UTC(2026, 11, 25, 4, 0, 0); // 北京时间 2026-12-25 12:00
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixedMs])); }
    static now() { return fixedMs; }
  };
  try {
    const { env } = makeEnv();
    globalThis.fetch = async () => jsonResp({ code: 200, weather1: '晴', name: '威海', nowinfo: { temperature: 5 } });
    const body = await (await callMw(env, '/Custom.xaml')).text();
    assert.ok(body.includes('今天是 圣诞节！'));
    assert.ok(body.includes('今天就是 圣诞节！'));
  } finally {
    globalThis.Date = RealDate;
  }
});

test('panel.xaml 正常替换无残留，被封禁 IP 不调用外部天气', async () => {
  globalThis.fetch = async () => jsonResp({ code: 200, weather1: '雨', name: '威海', nowinfo: { temperature: 10 } });
  const normal = makeEnv();
  const panel = await (await callMw(normal.env, '/panel.xaml')).text();
  assert.ok(!/__[A-Z][A-Z0-9_]*__/.test(panel));
  assert.match(panel, /第 \d+ 题 \/ 共 123 题/);

  let externalCalls = 0;
  globalThis.fetch = async () => { externalCalls++; return jsonResp({}); };
  const blocked = makeEnv({ 'block:list': '{"1.2.3.4":123456}' });
  const resp = await callMw(blocked.env, '/panel.xaml');
  const text = await resp.text();
  assert.match(text, /访问被拒绝/);
  assert.equal(externalCalls, 0, '被封禁请求直接返回，不请求天气接口');
});
