// 描画: 書き出した画素と警告から確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropWindow } from '../src/photo.js';
import { lum, parse, ratio } from '../src/color.js';
import { fc, runs, FONTS, METHODS, plainText, hex, real } from './support/gen.js';
import { bounds, codes, colors, draw, pack, pixels, plain, same, solid } from './support/draw.js';

const check = (n, ...a) => fc.assert(fc.asyncProperty(...a), runs(n));

test('はみ出しを知らせないとき、文字は指定した枠の外に描かれない', async () => {
  const rect = fc.tuple(real(0.05, 0.4), real(0.05, 0.4), real(0.3, 0.55), real(0.3, 0.55)), pick = (...a) => fc.constantFrom(...a);
  await check(60, plainText(1, 14), rect, pick('left', 'center', 'right'), pick('top', 'middle', 'bottom'), fc.constantFrom(...FONTS), pick(...METHODS), fc.boolean(), fc.integer({ min: 30, max: 160 }), async (headline, r, align, valign, font, kerning, vertical, size) => {
    const out = await draw({ headline }, plain({ rect: r, align, valign }, { font, kerning, vertical, size, color: 'mark', lineHeight: 1.3 }));
    if (codes(out).includes('overflow')) return;
    const b = bounds(out, (_, g) => g < 128), slack = 8; // 書体の枠を少しはみ出す字がある
    assert.ok(b[2] > 0, '文字が描かれていません');
    assert.ok(b[0] >= r[0] * 600 - slack && b[1] >= r[1] * 600 - slack && b[2] <= (r[0] + r[2]) * 600 + slack && b[3] <= (r[1] + r[3]) * 600 + slack, `${b}`);
  });
});

test('枠に入りきらない文言は、必ず知らせる', async () => {
  await check(12, plainText(60, 90), async (headline) => assert.ok(codes(await draw({ headline }, plain({ rect: [0.1, 0.1, 0.5, 0.2] }))).some((c) => /overflow|shrunk/.test(c))));
});

test('overrides は、配置ごとの値より優先される', async () => {
  const size = fc.integer({ min: 20, max: 90 });
  await check(15, plainText(1, 4), size, size, size, async (headline, base, layout, mine) => {
    same(await draw({ headline, overrides: { text: { headline: { size: mine } } } }, plain({}, { size: base }, { text: { headline: { size: layout } } })), await draw({ headline }, plain({}, { size: mine })));
    same(await draw({ headline }, plain({}, { size: base }, { text: { headline: { size: layout } } })), await draw({ headline }, plain({}, { size: layout })));
  });
});

test('文字と背景の明暗差が足りないときだけ、low_contrast を出す', async () => {
  await check(40, hex, hex, async (bg, ink) => {
    const c = ratio(lum(parse(bg)), lum(parse(ink)));
    fc.pre(Math.abs(c - 2.95) > 0.12); // 写真を縮めて測るときの丸めの分
    const r = await draw({ image: solid(bg, 60, 60), headline: '春の海' }, plain({}, { color: ink }));
    assert.equal(codes(r).includes('low_contrast'), c < 2.95, `${c}`);
  });
});

test('帯の文字が読みにくいとき、警告が勧める色に替えると、警告が消える', async () => {
  await check(30, hex, hex, async (panel, letters) => {
    const make = (colors) => draw({ headline: '春の海' }, { ...plain({}, { color: 'letters', band: { color: 'panel', padX: 0.2, padY: 0.1 } }), colors: { ink: '#101010', paper: '#ffffff', ...colors } });
    const w = (await make({ panel, letters })).warnings.find((v) => v.code === 'low_contrast');
    fc.pre(!!w);
    const [, name, , to] = /(背景|文字)の色 (#\w{6}) を (#\w{6}) にすると/.exec(w.message);
    assert.ok(!codes(await make(name === '背景' ? { panel: to, letters } : { panel, letters: to })).includes('low_contrast'));
  });
});

test('auto の文字色は、写真によらず、パネルに対して ink と paper のうち読みやすいほうになる', async () => {
  // パネルは box でも、図形で敷いた面でもよい
  await check(40, hex, hex, hex, hex, fc.boolean(), async (photo, panel, ink, paper, boxed) => {
    const [a, b] = [ink, paper].map((v) => ratio(lum(parse(panel)), lum(parse(v))));
    fc.pre(Math.abs(a - b) > 0.1 && ink !== paper);
    const style = plain(boxed ? { box: { color: panel, pad: 20 } } : {});
    style.colors = { ink, paper };
    if (!boxed) style.layouts.square.shapes = [{ type: 'rect', rect: [0, 0, 1, 1], color: panel }];
    const job = { image: solid(photo, 60, 60), headline: 'あいう' };
    same(await draw(job, style), await draw({ ...job, overrides: { text: { headline: { color: a > b ? 'ink' : 'paper' } } } }, style));
  });
});

test('明るい写真でも、scrim は指定した文字色が読める濃さまで影を敷く', async () => {
  await check(12, fc.integer({ min: 0, max: 255 }), fc.constantFrom('paper', 'ink'), fc.constantFrom('top', 'left'), async (v, color, scrim) => {
    const r = await draw({ image: solid(`#${v.toString(16).padStart(2, '0').repeat(3)}`, 60, 60), headline: '朝' }, plain({ scrim }, { color }));
    assert.ok(!codes(r).includes('low_contrast'));
  });
});

test('強調のマーカーは、句読点をまたいでも途切れない', async () => {
  await check(20, plainText(1, 3), fc.constantFrom('、', '。', '・', ''), plainText(1, 3), async (a, p, b) => {
    // 文字も同じ色にして、字がマーカーに重なっても線が切れて見えないようにする
    const r = await draw({ headline: `*${a}${p}${b}*` }, plain({ tone: 'dark' }, { size: 60, color: 'mark', emphasis: { marker: { color: 'mark', height: 0.12 } } })), d = pixels(r), w = r.canvas.width;
    const box = bounds(r, (R, G) => R > 240 && G < 20);
    let best = 0;
    for (let y = box[1]; y < box[3]; y++) for (let x = box[0], n = 0; x < box[2]; x++) { const i = (y * w + x) * 4; n = d[i] > 240 && d[i + 1] < 20 ? n + 1 : 0; best = Math.max(best, n); }
    assert.ok(best >= (box[2] - box[0]) * 0.97, `${best} / ${box}`);
  });
});

test('商品は、指定した位置を中心に、指定した高さで置く', async () => {
  const style = { colors, text: { headline: { font: FONTS[1], size: 40 } }, layouts: { square: { product: { at: [0.5, 0.5], height: 0.5 }, groups: [] } } };
  await check(25, real(0, 1), real(0, 1), real(0.1, 0.9), async (x, y, height) => {
    const b = bounds(await draw({ image: pack, product: { at: [x, y], height } }, style), (r) => r < 130), h = height * 600, w = h * 0.6, clip = (v) => Math.min(600, Math.max(0, v));
    [x * 600 - w / 2, y * 600 - h / 2, x * 600 + w / 2, y * 600 + h / 2].forEach((v, i) => assert.ok(Math.abs(b[i] - clip(v)) <= 3, `${b} / ${v}`));
  });
});

test('範囲補正は、切り抜き方が変わっても写真の同じ場所に付いていく', async () => {
  const grey = solid('#646464', 900, 700), at = fc.tuple(real(0, 1), real(0, 1));
  await check(20, at, real(1, 2), async (focus, zoom) => {
    const rect = [0.35, 0.35, 0.3, 0.3], r = await draw({ image: grey, focus, zoom, photo: { areas: [{ rect, brightness: 2, shape: 'rect', feather: 0 }] } }, plain({}));
    const c = cropWindow({ width: 900, height: 700 }, 600, 600, { focus, zoom }), map = (x, y) => [((x * 900 - c.x) / c.w) * 600, ((y * 700 - c.y) / c.h) * 600].map((v) => Math.min(600, Math.max(0, v)));
    const want = [...map(rect[0], rect[1]), ...map(rect[0] + rect[2], rect[1] + rect[3])];
    if (want[2] - want[0] < 4 || want[3] - want[1] < 4) return;
    bounds(r, (v) => v > 160).forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 2, `${v} / ${want[i]}`));
  });
});

test('書体にない字は、どこに混ざっていても知らせる', async () => {
  await check(15, plainText(0, 4), plainText(0, 4), fc.constantFrom('𠮷', '𩸽'), async (a, b, c) => {
    const r = await draw({ headline: a + c + b }, plain({}));
    assert.ok(r.warnings.some((w) => w.code === 'missing_glyph' && w.message.includes(c)));
  });
  await check(15, plainText(1, 8), async (t) => assert.ok(!codes(await draw({ headline: t }, plain({}))).includes('missing_glyph')));
});

test('maxLines を超える改行を指定したら、縮めずにそのまま守る', async () => {
  await check(10, fc.array(plainText(1, 4), { minLength: 3, maxLength: 4 }), async (rows) => assert.ok(!codes(await draw({ headline: rows.join('\n') }, plain({}, { size: 60, maxLines: 2 }))).some((c) => /overflow|shrunk/.test(c))));
});
