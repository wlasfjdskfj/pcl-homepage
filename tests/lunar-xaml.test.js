import test from 'node:test';
import assert from 'node:assert/strict';
import { getFestival, buildFestivalBanner, buildCountdownXaml } from '../functions/_lib/lunar.js';
import { escapeXaml, escapeXamlAttr } from '../functions/_lib/xaml.js';

test('公历节日匹配兼容字符串月份/日期（中间件真实入参）', () => {
  const f = getFestival({ year: '2026', month: '12', day: '25' });
  assert.equal(f && f.name, '圣诞节');
  assert.match(buildFestivalBanner(f), /今天是 圣诞节！/);
  assert.equal(getFestival({ year: '2026', month: '01', day: '01' })?.name, '元旦');
});

test('自定义节日同日字符串数字也能命中，空祝福语不显示 undefined', () => {
  const extra = [{ month: '3', day: '9', name: '自定义 "纪念日"' }];
  const f = getFestival({ year: 2027, month: 3, day: 9 }, extra);
  assert.equal(f?.name, '自定义 "纪念日"');
  const banner = buildFestivalBanner({ name: '测试', month: 1, day: 1 });
  assert.ok(!banner.includes('undefined'));
});

test('倒计时跨年和字符串年份数值处理正常', () => {
  // 12 月 26 日最近的目标仍是 12 月 31 日跨年夜（5 天）
  const x1 = buildCountdownXaml({ year: '2026', month: '12', day: '26' }, null, []);
  assert.match(x1, /跨年夜 · 还有 5 天/);
  // 显式目标已过时进入下一年，且目标名里的双引号已转义
  const x2 = buildCountdownXaml(
    { year: '2026', month: '12', day: '26' },
    { name: '考试 "A"', date: '2026-12-01' },
    []
  );
  assert.match(x2, /考试 &quot;A&quot; · 还有 340 天/);
});

test('XAML 转义覆盖引号并保留预置换行实体', () => {
  assert.equal(escapeXaml('a"b & <c>'), 'a&quot;b &amp; &lt;c&gt;');
  assert.equal(escapeXamlAttr('标题|第一行&#xA;第二行 "x" & y'),
    '标题|第一行&#xA;第二行 &quot;x&quot; &amp; y');
});
