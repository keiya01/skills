// 写真の補正: 画素の計算が、どの値でも守る性質
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { curveTable, retouch } from '../src/retouch.js';
import { applyLuts, autoLevels } from '../src/adjust.js';
import { boxBlur } from '../src/cutout.js';
import { analyse } from '../src/photo.js';
import { fc, runs, hex, real } from './support/gen.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));
const byte = fc.nat(255);
/** 画素の並びを補正する。toPhoto を省くと、出力と写真の位置は同じ */
const fix = (px, w, h, f) => { const d = Uint8ClampedArray.from(px); retouch(d, w, h, f, { u: 1, toPhoto: (x, y) => [x / w, y / h] }); return d; };
const flat = (w, h, [r, g, b]) => Array.from({ length: w * h }, () => [r, g, b, 255]).flat();
const ramp = flat(256, 1, [0, 0, 0]).map((v, i) => (i % 4 === 3 ? 255 : i >> 2));
const image = (w, h) => fc.array(byte, { minLength: w * h * 3, maxLength: w * h * 3 }).map((a) => Array.from({ length: w * h }, (_, i) => [...a.slice(i * 3, i * 3 + 3), 255]).flat());
const luma = (d, i = 0) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
const shade = (a, b, w = 256, h = 16) => { const c = createCanvas(w, h), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, w, h); return c; };

test('強さ 0 の補正は、写真を変えない', () => {
  check(60, image(7, 5), (px) => assert.deepEqual([...fix(px, 7, 5, { temperature: 0, highlights: 0, shadows: 0, sharpen: 0, blur: 0, vignette: 0, areas: [], curve: [[0, 0], [1, 1]] })], px));
});

test('透明度は変えず、値は必ず 0〜255 に収まる', () => {
  const f = fc.record({ temperature: real(-1, 1), highlights: real(-1, 1), shadows: real(-1, 1), sharpen: real(0, 1), blur: real(0, 0.2), vignette: real(0, 1) }, { requiredKeys: [] });
  check(100, image(6, 6), f, (px, o) => { const d = [...px]; retouch(d, 6, 6, o, { u: 1, toPhoto: () => [0, 0] }); d.forEach((v, i) => assert.ok(i % 4 === 3 ? v === 255 : Number.isInteger(v) && v >= 0 && v <= 255)); });
});

test('明部と暗部の補正は、どの組み合わせでも明るさの順序を入れ替えない', () => {
  check(500, real(-1, 1), real(-1, 1), (highlights, shadows) => { const d = fix(ramp, 256, 1, { highlights, shadows }); for (let i = 1; i < 256; i++) assert.ok(d[i * 4] >= d[i * 4 - 4], `${i}`); });
});

test('shadows は暗い所、highlights は明るい所に、指定した向きで強く効く', () => {
  check(200, real(0.1, 1), fc.constantFrom(1, -1), (v, sign) => {
    const [s, h] = [{ shadows: v * sign }, { highlights: v * sign }].map((f) => { const d = fix(ramp, 256, 1, f); return (y) => d[y * 4] - y; });
    assert.ok(s(48) * sign > 0 && h(190) * sign > 0);
    assert.ok(Math.abs(s(48)) > 5 * Math.abs(s(208)) && Math.abs(h(190)) > 5 * Math.abs(h(30)));
  });
});

test('色温度は、暖色なら赤を、寒色なら青を強め、灰色の明るさを保つ', () => {
  check(200, fc.integer({ min: 40, max: 200 }), real(0.1, 1), (y, t) => {
    const warm = fix(flat(1, 1, [y, y, y]), 1, 1, { temperature: t }), cool = fix(flat(1, 1, [y, y, y]), 1, 1, { temperature: -t });
    assert.ok(warm[0] > warm[2] && cool[0] < cool[2]);
    for (const d of [warm, cool]) assert.ok(Math.abs(luma(d) - y) < 1.5);
  });
});

const points = fc.uniqueArray(fc.nat(50), { minLength: 1, maxLength: 6 }).chain((xs) => fc.tuple(...xs.sort((a, b) => a - b).map((x) => fc.tuple(fc.constant(x / 50), real(0, 1)))));
test('カーブは指定した点を通り、点の高さが上がり続けるなら途中で下がらない', () => {
  check(300, points, (p) => {
    const t = curveTable(p), at = (x) => t[Math.round(x * 1024)];
    for (const [x, y] of p) assert.ok(Math.abs(at(x) - y) < 0.06, `${x}: ${at(x)} / ${y}`);
    const ys = p.map((q) => q[1]).sort((a, b) => a - b), up = curveTable(p.map(([x], i) => [x, ys[i]]));
    for (let i = 1; i < up.length; i++) assert.ok(up[i] >= up[i - 1] - 1e-6);
  });
  check(50, image(4, 4), (px) => assert.deepEqual([...fix(px, 4, 4, { curve: [[0, 1], [1, 0]] })], px.map((v, i) => (i % 4 === 3 ? v : 255 - v))));
});

test('範囲補正は、枠の中だけを変え、中央には指定した倍率で効く', () => {
  const rect = fc.tuple(real(0, 0.6), real(0, 0.6), real(0.2, 0.4), real(0.2, 0.4));
  check(150, rect, real(0.2, 2), fc.constantFrom('ellipse', 'rect'), real(0, 1), (r, brightness, shape, feather) => {
    const n = 40, d = fix(flat(n, n, [100, 100, 100]), n, n, { areas: [{ rect: r, brightness, shape, feather }] });
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const [px, py] = [(x + 0.5) / n, (y + 0.5) / n];
      if (px <= r[0] || py <= r[1] || px >= r[0] + r[2] || py >= r[1] + r[3]) assert.equal(d[(y * n + x) * 4], 100);
    }
    const mid = d[(Math.floor((r[1] + r[3] / 2) * n) * n + Math.floor((r[0] + r[2] / 2) * n)) * 4];
    assert.ok(Math.abs(mid - 100 * brightness) < Math.abs(brightness - 1) * 15 + 1, `${mid} / ${100 * brightness}`);
  });
});

test('周辺光量は中央を変えず、外へ行くほど暗くする', () => {
  check(100, fc.integer({ min: 5, max: 60 }), fc.integer({ min: 5, max: 60 }), real(0.1, 1), (a, b, vignette) => {
    const [w, h] = [a * 2 + 1, b * 2 + 1], d = fix(flat(w, h, [200, 200, 200]), w, h, { vignette }), at = (x) => d[(Math.round((x * b) / a) * w + x) * 4];
    assert.equal(d[(b * w + a) * 4], 200);
    for (let x = 1; x <= a; x++) assert.ok(at(x) >= at(x - 1));
    assert.ok(at(0) < 200 * (1 - 0.6 * vignette));
  });
});

test('ぼかしとシャープは無地を変えず、ぼかしは元の明るさの範囲を出ない', () => {
  check(60, fc.tuple(byte, byte, byte), real(0.01, 1), (c, v) => { for (const k of ['blur', 'sharpen']) { const px = flat(9, 9, c); fix(px, 9, 9, { [k]: v }).forEach((q, i) => assert.ok(Math.abs(q - px[i]) <= 1)); } });
  check(60, image(8, 6), real(0.01, 1), (px, blur) => { const d = fix(px, 8, 6, { blur }); for (let c = 0; c < 3; c++) { const s = px.filter((_, i) => i % 4 === c); d.filter((_, i) => i % 4 === c).forEach((v) => assert.ok(v >= Math.min(...s) - 1 && v <= Math.max(...s) + 1)); } });
  check(60, fc.array(real(0, 1), { minLength: 48, maxLength: 48 }), fc.nat(4), (a, r) => { for (const v of boxBlur(a, 8, 6, r)) assert.ok(v >= Math.min(...a) - 1e-5 && v <= Math.max(...a) + 1e-5); });
});

test('境目の差は、ぼかすと縮まり、シャープにすると広がる', () => {
  check(80, fc.integer({ min: 40, max: 110 }), fc.integer({ min: 140, max: 210 }), real(0.2, 1), (a, b, v) => {
    const w = 80, px = flat(w, 3, [0, 0, 0]).map((q, i) => (i % 4 === 3 ? 255 : (i >> 2) % w < w / 2 ? a : b)), step = (f) => { const d = fix(px, w, 3, f); return d[(w + w / 2) * 4] - d[(w + w / 2 - 1) * 4]; };
    assert.ok(step({ blur: v }) < (b - a) * 0.3 && step({ sharpen: v }) > b - a);
  });
});

test('自動補正の変換表は明るさの順序を保ち、強さ 0 なら何も変えず、強さに比例して効く', () => {
  check(80, hex, hex, real(0, 1), (a, b, s) => {
    const c = shade(a, b), half = autoLevels(c, s).luts, full = autoLevels(c).luts;
    for (const [k, t] of half.entries()) t.forEach((v, i) => { assert.ok(!i || v >= t[i - 1]); assert.ok(Math.abs(v - (i + (full[k][i] - i) * s)) <= 1.5); });
    assert.deepEqual(applyLuts(c, autoLevels(c, 0).luts).toBuffer('image/png'), c.toBuffer('image/png'));
  });
});

test('自動補正は、暗い写真を明るくし、整った写真をほぼ変えない', () => {
  const grey = (v) => `#${v.toString(16).padStart(2, '0').repeat(3)}`;
  check(60, fc.integer({ min: 0, max: 15 }), fc.integer({ min: 90, max: 160 }), (a, b) => assert.ok(autoLevels(shade(grey(a), grey(b))).luts[1][100] > 104));
  check(40, fc.nat(4), fc.integer({ min: 250, max: 255 }), (a, b) => assert.ok(Math.abs(autoLevels(shade(grey(a), grey(b))).luts[1][128] - 128) < 14));
});

test('自動補正は、透明な部分を数えない', () => {
  check(40, hex, hex, fc.nat(80), fc.nat(80), (a, b, x, y) => {
    const part = shade(a, b, 200, 200), c = createCanvas(300, 300);
    c.getContext('2d').drawImage(part, x, y);
    assert.deepEqual(autoLevels(c).info, autoLevels(part).info);
  });
});

test('写真の下調べは、無地なら静かと答え、細かい模様ほど大きい値を返す', () => {
  check(60, fc.nat(100), fc.integer({ min: 140, max: 255 }), fc.integer({ min: 2, max: 6 }), (p, q, n) => {
    const [a, b] = [p, q].map((v) => `rgb(${v} ${v} ${v})`);
    const make = (k) => { const c = createCanvas(96, 96), x = c.getContext('2d'); x.fillStyle = a; x.fillRect(0, 0, 96, 96); x.fillStyle = b; for (let i = 0; i < k; i++) x.fillRect((96 / k) * i, 0, 48 / k, 96); return analyse(c, 96, 96); };
    assert.equal(make(0).busy([0, 0, 1, 1]), 0);
    assert.ok(make(n * 2).busy([0, 0, 1, 1]) >= make(n).busy([0, 0, 1, 1]));
    const [lo, mid, hi] = make(n).lum([0, 0, 1, 1]);
    assert.ok(lo <= mid && mid <= hi);
  });
});
