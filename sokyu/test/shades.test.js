// 近い色のおすすめ: どの色を渡しても守る性質
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shades, withLightness, toOklab, contrast, shadeSheet } from '../src/shades.js';
import { fc, runs, hex, real } from './support/gen.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));
const far = (a, b) => { const p = toOklab(a), q = toOklab(b); return Math.hypot(...p.map((v, i) => v - q[i])); };
const others = fc.uniqueArray(hex, { minLength: 1, maxLength: 3 });

test('おすすめは明暗差の目安を満たし、それより近い候補で満たすものはない', () => {
  check(60, hex, others, real(1, 12), real(0, 1), (color, on, min, L) => {
    const r = shades(color, on, { mins: [min] }), rival = withLightness(color, L);
    for (const q of r.recommended) {
      const against = q.on === 'すべて' ? on : [q.on], ok = (c) => against.every((o) => contrast(c, o) >= min), best = q[min];
      if (best) assert.ok(ok(best.color));
      // 任意の明るさの色と比べる。0.01 は候補の刻みと、色を整数に丸める分の余裕
      if (ok(rival)) { if (best) assert.ok(far(color, best.color) <= far(color, rival) + 0.01); else assert.ok(against.every((o) => contrast(rival, o) < min + 0.3)); }
    }
  });
});

test('指定した色が目安を満たしていれば、そのまま勧める', () => {
  check(200, hex, hex, (color, on) => {
    const min = contrast(color, on), r = shades(color, [on], { mins: [min] }).recommended[0][min];
    assert.equal(r.color, color); assert.equal(r.change, 'そのまま');
  });
});

test('明るさを変えても、色合いは変わらない', () => {
  check(500, hex, real(0.25, 0.9), (color, L) => {
    const [, a, b] = toOklab(color), [l, p, q] = toOklab(withLightness(color, L));
    assert.ok(Math.abs(l - L) < 0.01, `${l} / ${L}`);
    assert.ok(Math.abs(a * q - b * p) < 0.008 * Math.hypot(a, b) + 1e-4 && a * p + b * q >= -1e-3, 'hue');
    assert.ok(Math.hypot(p, q) < Math.hypot(a, b) + 0.008, '元より鮮やかにならない');
  });
});

test('並べる色は暗い順で、指定した色を必ず1つ含む', () => {
  check(100, hex, others, (color, on) => {
    const { shades: row } = shades(color, on), Ls = row.map((s) => toOklab(s.color)[0]);
    assert.deepEqual(Ls, [...Ls].sort((a, b) => a - b));
    assert.equal(row.length, 9);
    // 段数を丸めるため、間隔は平均(0.77 / 8)の半分、約 0.048 まで狭くなる。残りは、色を整数に丸める分の余裕
    for (let i = 1; i < Ls.length; i++) assert.ok(Ls[i] - Ls[i - 1] > 0.045, '隣と見分けられる');
    assert.deepEqual(row.filter((s) => s.original).map((s) => s.color), [color]);
  });
});

test('一覧の画像は、並べた色と相手の色をそのまま見せる', () => {
  check(10, hex, others, (color, on) => {
    const r = shades(color, on), x = shadeSheet(r).getContext('2d');
    const at = (px, py) => '#' + [...x.getImageData(px, py, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
    r.shades.forEach((s, i) => on.forEach((o, j) => { const [px, py] = [100 + i * 162, 56 + j * 140]; assert.equal(at(px + 5, py + 5), s.color); assert.equal(at(px + 145, py + 5), o); }));
  });
});
