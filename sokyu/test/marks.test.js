// 切り抜きの手直しの印
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutout } from '../src/cutout.js';
import { fc, runs, real } from './support/gen.js';
import { H, W, at, box, circle, scene } from './support/scene.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));

test('keep と drop の印は、中央でも輪郭のすぐ内外でも、色の推定より優先される', () => {
  check(6, circle, real(0, 2 * Math.PI), (s, a) => {
    const img = scene(s), p = (d, t) => [(s.cx + Math.cos(t) * d) / W, (s.cy + Math.sin(t) * d) / H], out = p(s.r + 6, a), inn = p(s.r - 6, a + Math.PI);
    const cut = cutout(img, { subject: box(s), keep: [[...out, 0.004]], drop: [[...inn, 0.004], [s.cx / W, s.cy / H, 0.04]] });
    assert.equal(at(cut, ...out), 1);
    assert.equal(at(cut, ...inn), 0);
    assert.ok(at(cut, s.cx / W, s.cy / H) < 0.1);
  });
});
