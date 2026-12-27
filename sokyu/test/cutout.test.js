// 切り抜き: 正解の分かる写真を作り、位置・大きさ・色を変えて確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutout } from '../src/cutout.js';
import { fc, runs } from './support/gen.js';
import { box, circle, iou, scene } from './support/scene.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));

test('ボケた背景の被写体を、枠があってもなくても正解どおりに切り抜く', () => {
  check(6, circle, fc.boolean(), (s, framed) => {
    const img = scene(s), opt = framed ? { subject: box(s) } : {}, cut = cutout(img, opt);
    assert.equal(cut.quality, 'good');
    assert.ok(iou(cut, s) > 0.95, `${iou(cut, s)}`);
    for (const v of cut.alpha) if (!(v >= 0 && v <= 1)) assert.fail(`${v}`);
  });
});
