// 输出两份经中间件组装后的 XAML，供 Python XML 解析器做严格语法验收
import { readFileSync } from 'node:fs';
import { onRequest } from '../functions/_middleware.js';

const customXaml = readFileSync(new URL('../Custom.xaml', import.meta.url), 'utf8');
const panelXaml = readFileSync(new URL('../panel.xaml', import.meta.url), 'utf8');

const kvData = new Map([
  ['quote_custom', 'A&B "测试" $&'],
]);
const env = {
  HOMEPAGE_KV: {
    async get(k) { return kvData.has(k) ? kvData.get(k) : null; },
    async put(k, v) { kvData.set(k, String(v)); },
  },
  APIHZ_ID: 'id', APIHZ_KEY: 'key',
  ASSETS: {
    async fetch(req) {
      const href = typeof req === 'string' ? req : (req.url || req.href);
      const body = new URL(href).pathname === '/panel.xaml' ? panelXaml : customXaml;
      return new Response(body, { status: 200 });
    },
  },
};

globalThis.fetch = async () => new Response(JSON.stringify({
  code: 200, weather1: '晴', name: '威海', nowinfo: { temperature: 8, windSpeed: 2 },
}), { headers: { 'Content-Type': 'application/json' } });

async function render(path, fixedMs) {
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixedMs])); }
    static now() { return fixedMs; }
  };
  try {
    const waits = [];
    const resp = await onRequest({
      request: new Request('https://example.test' + path, {
        headers: { 'User-Agent': 'PCL2/2.13.0', 'CF-Connecting-IP': '1.2.3.4' },
      }),
      env,
      next: async () => new Response('next'),
      waitUntil(p) { waits.push(p); },
    });
    const text = await resp.text();
    await Promise.all(waits);
    return text;
  } finally {
    globalThis.Date = RealDate;
  }
}

const home = await render('/Custom.xaml', Date.UTC(2026, 11, 25, 4, 0, 0));
const panel = await render('/panel.xaml', Date.UTC(2026, 11, 25, 4, 5, 0));
process.stdout.write(JSON.stringify({ home, panel }));
