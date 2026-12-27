// 被写体と背景を分けて扱う描画
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/color.js';
import { fc, runs, plainText, hex, real } from './support/gen.js';
import { codes, draw, pack, pixels, plain, solid } from './support/draw.js';

const check = (n, ...a) => fc.assert(fc.asyncProperty(...a), runs(n));

test('背景色の差し替えは、背景だけに効き、被写体の色を変えない', async () => {
  await check(10, hex, async (color) => {
    const at = (r, x, y) => [...pixels(r).slice((y * 600 + x) * 4, (y * 600 + x) * 4 + 3)], look = { zoom: 1, focus: [0.5, 0.5] };
    const [a, b] = [await draw({ image: pack, ...look }, plain({})), await draw({ image: pack, ...look, photo: { background: { color } } }, plain({}))];
    assert.deepEqual(at(b, 20, 300), parse(color));
    at(b, 300, 300).forEach((v, i) => assert.ok(Math.abs(v - at(a, 300, 300)[i]) <= 3));
  });
});

test('subject に文字が重なったときだけ警告し、subject がなければ確かめていないと知らせる', async () => {
  const photo = solid('#8090a0', 500, 500); // 切り抜きは重いので、同じ写真を使い回す
  await check(8, plainText(3, 5), async (headline) => {
    const look = (subject) => draw({ image: photo, headline, subject, focus: [0.5, 0.5] }, plain({ rect: [0.1, 0.1, 0.8, 0.3] }));
    assert.equal((await look()).unwatched, true);
    const [hit, clear] = [await look([0.05, 0.05, 0.9, 0.4]), await look([0.3, 0.7, 0.4, 0.2])];
    assert.ok(codes(hit).includes('text_on_subject') && !hit.unwatched);
    assert.ok(!codes(clear).includes('text_on_subject') && !clear.unwatched);
  });
});

test('被写体が色の面に大きく隠れたときだけ警告する', async () => {
  const photo = solid('#8090a0', 500, 500), box = [0.3, 0.3, 0.4, 0.4];
  const face = fc.constantFrom((p) => ({ type: 'rect', rect: [0, 0, 1, 0.3 + 0.4 * p] }), (p) => ({ type: 'rect', rect: [0.7 - 0.4 * p, 0, 0.5, 1] }), (p) => ({ type: 'slant', depth: 0, rect: [0, 0.7 - 0.4 * p, 1, 1] }));
  await check(20, face, real(0, 1), fc.boolean(), async (shape, part, faint) => {
    if (Math.abs(part - 0.1) < 0.03) return; // 境目の近くは、縮小の丸めで変わる
    const s = { ...shape(part), color: 'paper', ...(faint && { opacity: 0.3 }) };
    const r = await draw({ image: photo, subject: box, focus: [0.5, 0.5] }, plain({}, {}, { shapes: [s] }));
    assert.equal(codes(r).includes('subject_hidden'), !faint && part > 0.1, `${JSON.stringify(s)} ${part}`);
  });
});

test('被写体がまとまりの面に隠れたときも警告する', async () => {
  const photo = solid('#8090a0', 500, 500);
  await check(8, plainText(2, 4), fc.boolean(), async (headline, over) => {
    const group = { rect: over ? [0.2, 0.2, 0.6, 0.6] : [0.05, 0.05, 0.5, 0.15], box: { color: 'paper', pad: 0, fill: 'rect' } };
    const r = await draw({ image: photo, headline, subject: [0.3, 0.3, 0.4, 0.4], focus: [0.5, 0.5] }, plain(group));
    assert.equal(codes(r).includes('subject_hidden'), over);
  });
});
