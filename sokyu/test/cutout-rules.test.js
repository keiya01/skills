// 切り抜き: 再現性、切り抜けない写真、透明な写真、細い部品の扱い
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { cutout } from '../src/cutout.js';
import { separate } from '../src/adjust.js';
import { fc, runs } from './support/gen.js';
import { at, circle, scene } from './support/scene.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));
test('同じ写真と指定からは、同じ結果を返す', () => {
  check(2, circle, (s) => assert.deepEqual(cutout(scene(s)).alpha, cutout(scene(s)).alpha));
});

test('被写体のない写真では、切り抜けないと答える', () => {
  check(5, fc.integer({ min: 1, max: 1e6 }), (seed) => assert.equal(cutout(scene({ seed })).quality, 'poor'));
});

test('背景が透明な画像はそのまま使い、角だけが透明な写真は切り抜き済みとみなさない', () => {
  const side = fc.integer({ min: 80, max: 240 }), pos = fc.integer({ min: 20, max: 140 });
  check(12, pos, pos, side, side, (x, y, w, h) => {
    const c = createCanvas(400, 400), k = c.getContext('2d');
    k.fillStyle = '#a03020'; k.fillRect(x, y, w, h);
    const cut = separate(c, { subject: [x / 400, y / 400, w / 400, h / 400] });
    assert.equal(cut.quality, 'mask');
    assert.equal(at(cut, (x + w / 2) / 400, (y + h / 2) / 400), 1);
    assert.equal(at(cut, 0.01, 0.01), 0);
  });
  check(6, fc.integer({ min: 40, max: 120 }), (r) => {
    const c = createCanvas(400, 400), k = c.getContext('2d');
    k.fillStyle = '#888'; k.beginPath(); k.roundRect(0, 0, 400, 400, r); k.fill();
    assert.notEqual(separate(c, { subject: [0.3, 0.3, 0.4, 0.4] }).quality, 'mask');
  });
});

// 例で残す: 細い部品と影の両立は、撮影条件を決めた1枚で品質の下限を見張る。条件を広げると、正解の基準そのものが決まらない
test('例: 無地の背景では、細い部品を残し、影を取り除く', () => {
  const c = createCanvas(1400, 1000), x = c.getContext('2d');
  x.fillStyle = '#c2c5c6'; x.fillRect(0, 0, 1400, 1000);
  x.filter = 'blur(14px)'; x.fillStyle = 'rgba(40,41,42,0.6)'; x.fillRect(320, 430, 770, 300); x.filter = 'none';
  x.fillStyle = '#1f9d63'; x.fillRect(300, 400, 800, 300);
  for (let i = 0; i < 14; i++) { x.fillStyle = '#7f8478'; x.fillRect(340 + i * 54, 330, 9, 75); }
  const cut = cutout(c, { subject: [0.2, 0.31, 0.6, 0.41] }), a = (px, py) => cut.alpha[Math.round((py / 1000) * cut.h) * cut.w + Math.round((px / 1400) * cut.w)];
  assert.equal(cut.quality, 'good');
  for (let i = 0; i < 14; i++) assert.ok(a(344 + i * 54, 340) > 0.6, `ピン${i}`);
  for (let i = 0; i < 13; i++) assert.ok(a(371 + i * 54, 360) < 0.1, `すき間${i}`);
  for (const px of [400, 700, 1000]) assert.ok(a(px, 712) < 0.1, `影${px}`);
  assert.ok(a(700, 690) > 0.9);
});
