// 同梱スタイル: 文言を変えても、読める画像になる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/render.js';
import { FORMATS, resolveFormat } from '../src/formats.js';
import { readJob } from '../src/check.js';
import { listStyles, loadStyle } from '../src/style.js';
import { fc, runs, anyText, plainText } from './support/gen.js';
import { codes, draw, landscape, pack, same } from './support/draw.js';

const check = (n, ...a) => fc.assert(fc.asyncProperty(...a), runs(n));

const styles = listStyles().map((s) => s.name).filter((n) => ['tokka', 'kippari', 'shizuka', 'yawaraka', 'shuyaku'].includes(n));
// 目安どおりの長さの文言
const copy = fc.record({ eyebrow: plainText(2, 6), headline: fc.tuple(plainText(2, 5), plainText(2, 5), fc.boolean()).map(([a, b, em]) => `${a}\n${em ? `*${b}*` : b}`), sub: plainText(4, 12), cta: plainText(3, 5) });
// 縦組みの指定がある書体でも必ず通るよう、組み合わせは全部を回し、文言だけを毎回変える
for (const style of styles) test(`${style}: 目安どおりの文言なら、どのサイズでも、はみ出しや読めない文字が出ない`, async () => {
  for (const format of Object.keys(FORMATS)) await check(1, copy, async (c) => {
    const r = await draw({ image: style === 'shuyaku' ? pack : landscape, ...c }, style, format);
    assert.deepEqual(r.warnings.filter((w) => ['overflow', 'low_contrast', 'unsafe_area', 'small_text', 'text_overlap'].includes(w.code)), []);
    assert.deepEqual([r.canvas.width, r.canvas.height], FORMATS[format].size);
  });
});

test('どんな長さや記号の文言でも、止まらずに指定のサイズで描き、警告には理由を付ける', async () => {
  const messy = fc.oneof(anyText(1, 60), fc.string({ unit: 'grapheme', minLength: 1, maxLength: 20 }), fc.constantFrom('*', '**', '\n', '\\*', '𠮷野家', ' ')), w = fc.integer({ min: 200, max: 700 }), h = fc.integer({ min: 200, max: 700 });
  const job = fc.record({ headline: messy, sub: messy, badge: messy, cta: messy, price: messy, points: messy, note: messy }, { requiredKeys: ['headline'] });
  await check(25, job, fc.constantFrom('tokka', 'kippari', 'shizuka', 'yawaraka'), w, h, async (j, style, a, b) => {
    fc.pre(a / b <= 2.6 && a / b >= 0.4);
    let ready; try { ready = readJob({ image: landscape, ...j }); } catch (e) { assert.match(e.message, /金額が2つ|price/); return; }
    const r = await render(ready, loadStyle(style), resolveFormat(`${a}x${b}`));
    assert.deepEqual([r.canvas.width, r.canvas.height], [a, b]);
    for (const m of r.warnings) assert.ok(m.code && m.message);
  });
});

test('同じ job からは同じ画像ができ、null は書かないのと同じになる', async () => {
  await check(8, copy, fc.constantFrom('tokka', 'kippari', 'shizuka', 'yawaraka'), fc.subarray(['product', 'badge', 'photo', 'focus', 'overrides']), async (c, style, keys) => {
    const j = { image: landscape, ...c }, a = await draw(j, style);
    same(a, await draw({ ...j, ...Object.fromEntries(keys.map((k) => [k, null])) }, style));
  });
});

// 例で残す: 複数の要素が並ぶ同梱スタイルの行。特定の組み合わせで起きた不具合の再発を見張る
test('例: 行の中の文章は、残りの幅で折り返す', async () => {
  const r = await draw({ image: landscape, headline: 'あ', price: '980円', cta: '店舗を見る', sub: '2日間だけのまとめ買いセールを開催しています' }, 'tokka', 'feed');
  assert.deepEqual(codes(r), []);
});
