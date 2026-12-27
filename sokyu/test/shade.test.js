// 切り抜き: 境目のはっきりした濃い影。正解の分かる写真を、背景・商品の色、影の濃さと向きを変えて作る
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { cutout } from '../src/cutout.js';
import { fc, runs, real } from './support/gen.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));
const [W, H, X, Y, w, h] = [800, 700, 260, 220, 260, 240];
const encode = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const css = (c, k = 1) => `rgb(${c.map((v) => encode(v * k)).join(' ')})`;
/** 光の量で色を決め、影はどの成分も同じ割合で暗くする */
function photo({ back, item, depth, dx, dy, framed }) {
  const c = createCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = css(back); x.fillRect(0, 0, W, H);
  x.fillStyle = css(back, depth); x.fillRect(X + dx, Y + dy, w, h);
  x.fillStyle = css(item); x.fillRect(X, Y, w, h);
  const cut = cutout(c, framed ? { subject: [X / W, Y / H, w / W, h / H] } : {});
  return { cut, at: (px, py) => cut.alpha[Math.floor((py / H) * cut.h) * cut.w + Math.floor((px / W) * cut.w)] };
}
const light = { framed: fc.boolean(), depth: real(0.15, 0.5), dx: fc.integer({ min: 25, max: 50 }).chain((v) => fc.constantFrom(v, -v)), dy: fc.integer({ min: 25, max: 50 }) };

test('色みのある背景では、濃い影を取り除き、商品を残す', () => {
  // 背景は暖色、商品は青から緑。色が離れていて、正解がはっきりする組み合わせ
  const warm = fc.tuple(real(0.8, 1), real(0.55, 0.65), real(0.45, 0.6)), cool = fc.tuple(real(0, 0.06), real(0.1, 0.35), real(0.3, 0.7));
  check(6, fc.record({ back: warm, item: cool, ...light }), (s) => {
    const { cut, at } = photo(s);
    assert.equal(cut.quality, 'good');
    assert.ok(at(X + w / 2 + s.dx, Y + h + s.dy / 2) < 0.1, '下の影');
    assert.ok(at(s.dx > 0 ? X + w + s.dx / 2 : X + s.dx / 2, Y + h / 2 + s.dy) < 0.1, '横の影');
    for (const [px, py] of [[X + 8, Y + 8], [X + w - 8, Y + 8], [X + w / 2, Y + h / 2], [X + 8, Y + h - 8], [X + w - 8, Y + h - 8]]) assert.ok(at(px, py) > 0.9, `商品 ${px},${py}`);
  });
});

test('灰色や白の背景で影が残ったときは、good と答えない', () => {
  const grey = real(0.5, 0.95).map((v) => [v, v, v]), cool = fc.tuple(real(0, 0.06), real(0.1, 0.35), real(0.3, 0.7));
  check(6, fc.record({ back: grey, item: cool, ...light }), (s) => {
    const { cut, at } = photo(s);
    if (at(X + w / 2 + s.dx, Y + h + s.dy / 2) > 0.5) assert.notEqual(cut.quality, 'good');
  });
});
