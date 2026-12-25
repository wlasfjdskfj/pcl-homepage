// KV 安全读取工具：失败/不存在时返回兜底值，避免单点 KV 异常拖垮主页

let cacheByEnv = new WeakMap();

function kvGet(env, key, fallback) {
  try {
    if (!env || !env.HOMEPAGE_KV) return Promise.resolve(fallback);
    return env.HOMEPAGE_KV.get(key).then(
      (v) => (v === null || v === undefined ? fallback : v),
      () => fallback
    );
  } catch (e) {
    return Promise.resolve(fallback);
  }
}

async function kvGetJson(env, key, fallback) {
  const raw = await kvGet(env, key, null);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

// 实例内短缓存：只缓存“成功读取”的结果，KV 报错时不缓存兜底值。
// Cloudflare 同一 isolate 会处理大量请求，30s 缓存可把热路径 KV 读次数降一个数量级。
async function kvGetCached(env, key, fallback, ttlMs = 30000) {
  if (!env || !env.HOMEPAGE_KV) return fallback;
  let cache = cacheByEnv.get(env);
  if (!cache) {
    cache = new Map();
    cacheByEnv.set(env, cache);
  }
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) {
    return hit.value === null || hit.value === undefined ? fallback : hit.value;
  }
  try {
    const raw = await env.HOMEPAGE_KV.get(key);
    cache.set(key, { at: now, value: raw });
    if (cache.size > 100) {
      cache.delete(cache.keys().next().value);
    }
    return raw === null || raw === undefined ? fallback : raw;
  } catch (e) {
    return fallback;
  }
}

async function kvGetJsonCached(env, key, fallback, ttlMs = 30000) {
  const raw = await kvGetCached(env, key, null, ttlMs);
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

// 供测试与手动失效使用
function clearKvLocalCache(env) {
  if (env) cacheByEnv.delete(env);
  else cacheByEnv = new WeakMap();
}

export { kvGet, kvGetJson, kvGetCached, kvGetJsonCached, clearKvLocalCache };
