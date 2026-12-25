import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWeather, buildWeatherXaml } from '../functions/_lib/weather.js';
import { clearKvLocalCache } from '../functions/_lib/kv.js';
import { FakeKV, jsonResp } from './helpers.js';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  clearKvLocalCache();
});

function apihzOk() {
  return jsonResp({
    code: 200,
    weather1: '晴', weather2: '晴',
    name: '威海',
    nowinfo: { temperature: '12.6', windSpeed: '2' },
  });
}

test('主源天气写 KV 缓存，第二次命中缓存且版本号走短缓存', async () => {
  clearKvLocalCache();
  const kv = new FakeKV();
  const env = { HOMEPAGE_KV: kv, APIHZ_ID: 'id', APIHZ_KEY: 'key' };
  let externalCalls = 0;
  globalThis.fetch = async (url) => {
    externalCalls++;
    assert.ok(String(url).startsWith('https://cn.apihz.cn/'));
    return apihzOk();
  };

  const r1 = await fetchWeather(env, '1.2.3.4');
  const r2 = await fetchWeather(env, '1.2.3.4');
  assert.match(r1.body, /13°/);
  assert.match(r1.body, /威海/);
  assert.equal(r1.kind, 'clear');
  assert.match(r2.body, /13°/); assert.match(r2.body, /威海/);
  assert.equal(externalCalls, 1, '第二次不应再请求外部天气接口');
  assert.equal(kv.putCalls.length, 1);
  assert.equal(kv.putCalls[0].opts.expirationTtl, 3600);
  assert.equal(kv.getCalls.filter((k) => k === 'weather_version').length, 1, 'weather_version 应命中实例内短缓存');
});

test('主源数据温度为空视为无效，自动走兜底并把兜底结果写入缓存', async () => {
  clearKvLocalCache();
  const kv = new FakeKV();
  const env = { HOMEPAGE_KV: kv, APIHZ_ID: 'id', APIHZ_KEY: 'key' };
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    seen.push(u);
    if (u.startsWith('https://cn.apihz.cn/')) {
      return jsonResp({ code: 200, weather1: '晴', nowinfo: { temperature: null } });
    }
    if (u.startsWith('https://ipwho.is/')) {
      return jsonResp({ success: true, latitude: 37.5, longitude: 122.1, city: '威海' });
    }
    if (u.startsWith('https://api.open-meteo.com/')) {
      return jsonResp({ current: { temperature_2m: -3.2, weather_code: 71, wind_speed_10m: 15 } });
    }
    throw new Error('unexpected url: ' + u);
  };

  const r1 = await fetchWeather(env, '5.6.7.8');
  const r2 = await fetchWeather(env, '5.6.7.8');
  assert.match(r1.body, /-3°/);
  assert.match(r1.body, /小雪/);
  assert.equal(r1.kind, 'snow');
  assert.ok(!r1.body.includes('NaN'));
  assert.match(r2.body, /Open-Meteo/);
  assert.equal(seen.length, 3, '第二次应从缓存返回，不再重复 geo + Open-Meteo 三次请求');
  assert.equal(kv.putCalls.length, 1);
});

test('所有天气源失败返回提示卡片，非法温度不渲染 NaN', async () => {
  clearKvLocalCache();
  globalThis.fetch = async () => { throw new Error('network down'); };
  const env = { APIHZ_ID: 'id', APIHZ_KEY: 'key' };
  const r = await fetchWeather(env, '9.9.9.9');
  assert.match(r.body, /天气获取失败/);
  assert.match(buildWeatherXaml('威海', Number.NaN, '晴', 10, '源'), /天气获取失败/);
});
