// 入力の読み取りと、写真・サイズの計算
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORMATS, pickLayout, resolveFormat } from '../src/formats.js';
import { checkPerFormat, jobFor, readJob } from '../src/check.js';
import { parse, ratio, lum, toHex } from '../src/color.js';
import { merge } from '../src/style.js';
import { cropWindow } from '../src/photo.js';
import { checkPhoto } from '../src/retouch.js';
import { fc, runs, anyText, hex, real } from './support/gen.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));
const read = (o) => readJob({ image: 'a.png', ...o });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} / ${b}`);
// オブジェクトが元から持つ名前も混ぜる。表を引くだけの確認は、これらを通してしまう
const oddKey = fc.oneof(fc.string({ minLength: 1 }), fc.constantFrom('constructor', 'toString', 'valueOf', 'hasOwnProperty', 'headlin', 'Image'));

const amount = fc.tuple(fc.integer({ min: 1, max: 999 }), fc.array(fc.nat(999), { maxLength: 2 })).map(([a, b]) => [a, ...b.map((v) => String(v).padStart(3, '0'))].join(','));
const label = fc.constantFrom('', '初回', '5個セット', '2日間限定', 'お一人様');
const sign = fc.constantFrom('¥', '￥', '$', '€', '£');

test('価格を、ラベル・数字・単位に分ける', () => {
  check(300, label, amount, fc.constantFrom('', ' '), (l, n, gap) => {
    const want = { ...(l && { label: l }), value: n, unit: '円' };
    assert.deepEqual(read({ price: `${l} ${n}${gap}円` }).price, want);
    assert.deepEqual(read({ price: { value: `${l} ${n}円` } }).price, want);
  });
  check(200, label, sign, amount, (l, s, n) => assert.deepEqual(read({ price: `${l} ${s}${n}` }).price, { ...(l && { label: l }), value: s + n, unit: '' }));
  check(100, anyText().filter((s) => s.trim() && !/\d/.test(s)), (s) => assert.deepEqual(read({ price: s }).price, { value: s.trim(), unit: '' }));
  assert.equal(read({ price: { value: 0 } }).price.value, '0'); // 境目の値。0 を「なし」と取り違えない
});

test('金額が2つある価格は、書き方によらず止める', () => {
  check(300, amount, amount, fc.constantFrom('→', '⇒', '➡', '->', '=>', '〜', '～', '~'), fc.constantFrom('', ' '), (a, b, arrow, gap) => assert.throws(() => read({ price: `${a}${gap}${arrow}${gap}${b}円` }), /2つ/));
  check(100, amount, amount, fc.constantFrom('が', 'から', ' '), (a, b, t) => assert.throws(() => read({ price: `${a}円${t}${b}円` }), /2つ/));
  check(100, amount, amount, sign, (a, b, s) => assert.throws(() => read({ price: `${s}${a} ${s}${b}` }), /2つ/));
});

const jobs = fc.record({
  headline: anyText(), cta: fc.array(anyText(), { minLength: 1, maxLength: 3 }).map((a) => a.join('\n')), points: anyText(), behind: fc.constantFrom('true', 'false', true, false),
  price: fc.oneof(amount, fc.nat()), zoom: fc.constantFrom('1', 2, '3.5'), quality: fc.integer({ min: 1, max: 100 }), subject: fc.constantFrom([0.1, 0.2, 0.3, 0.4], [0, 0, 1, 1]),
}, { requiredKeys: [], noNullPrototype: true });

test('読み取りは元の job を変えず、読み取った結果をもう一度読んでも変わらない', () => {
  check(300, jobs, (j) => {
    const src = { image: 'a.png', ...j }, before = structuredClone(src), a = readJob(src);
    assert.deepEqual(src, before);
    assert.deepEqual(readJob(a), a);
    if (a.cta) assert.ok(!a.cta.includes('\n'));
  });
});

test('空白と改行だけのボタンと特長は、書かないのと同じ', () => {
  const blank = fc.array(fc.constantFrom(' ', '\n', '\u3000', '\t'), { minLength: 1, maxLength: 5 }).map((a) => a.join(''));
  check(200, jobs, blank, fc.array(blank, { minLength: 1, maxLength: 3 }), (j, cta, points) => {
    const { cta: _, points: __, ...rest } = j;
    assert.deepEqual(read({ ...rest, cta, points }), read(rest));
    assert.deepEqual(read({ ...rest, points: [...points, '軽い'] }).points, ['軽い']);
  });
});

test('null と空文字は、書かないのと同じ', () => {
  check(200, jobs, fc.subarray(['eyebrow', 'sub', 'badge', 'focus', 'logo', 'product', 'photo', 'overrides']), fc.constantFrom(null, ''), (j, keys, none) => assert.deepEqual(read({ ...j, ...Object.fromEntries(keys.map((k) => [k, none])) }), read(j)));
});

test('知らない項目は、その名前を示して止める', () => {
  const known = Object.keys(read({ headline: 'x' }));
  const names = ['headline', 'eyebrow', 'sub', 'note', 'brand', 'price', 'cta', 'points', 'badge', 'logo', 'style', 'format', 'focus', 'zoom', 'flip', 'subject', 'photo', 'product', 'behind', 'overrides', 'quality', 'out', '$comment', 'at', 'height', 'rotate', 'shadow', 'blur', 'color', 'rect', 'shape', 'curve', 'areas', 'tint', 'auto', 'mask', ...known];
  const says = (f, k) => assert.throws(f, (e) => e.message.includes(`"${k}"`) || e.message.includes(`.${k}"`));
  check(300, oddKey.filter((k) => !names.includes(k) && k !== '__proto__'), (k) => {
    says(() => read({ [k]: 1 }), k);
    says(() => read({ product: { [k]: 1 } }), k);
    says(() => checkPhoto({ [k]: 1 }), k);
    says(() => checkPhoto({ background: { [k]: 1 } }), k);
    says(() => checkPhoto({ areas: [{ rect: [0, 0, 1, 1], brightness: 1, [k]: 1 }] }), k);
  });
});

test('数の項目は、範囲の中を通し、外を止める', () => {
  const both = { temperature: [-1, 1], highlights: [-1, 1], shadows: [-1, 1], brightness: [0, 3], contrast: [0, 3], saturate: [0, 3], sharpen: [0, 1], blur: [0, 1], vignette: [0, 1] };
  check(400, fc.constantFrom(...Object.entries(both)), real(-5, 5), ([k, [lo, hi]], v) => {
    if (v >= lo && v <= hi) checkPhoto({ [k]: v }); else assert.throws(() => checkPhoto({ [k]: v }), new RegExp(k));
  });
  check(200, real(-1, 6), (v) => { if (v >= 1 && v <= 5) assert.equal(read({ zoom: v }).zoom, v); else assert.throws(() => read({ zoom: v }), /zoom/); });
  check(200, fc.array(real(-0.5, 1.5), { minLength: 3, maxLength: 5 }), (r) => {
    const ok = r.length === 4 && r.every((v) => v >= 0 && v <= 1) && r[2] > 0 && r[3] > 0;
    if (ok) read({ subject: r }); else assert.throws(() => read({ subject: r }), /subject/);
  });
  check(200, fc.array(fc.tuple(real(0, 1), real(0, 1)), { minLength: 1, maxLength: 5 }), (curve) => {
    if (curve.every((p, i) => !i || p[0] > curve[i - 1][0])) checkPhoto({ curve }); else assert.throws(() => checkPhoto({ curve }), /curve/);
  });
});

test('文字の項目に、文字と数以外を書くと、項目の名前を示して止める', () => {
  check(100, fc.constantFrom('headline', 'eyebrow', 'sub', 'note', 'brand', 'cta', 'badge'), fc.oneof(fc.boolean(), fc.array(fc.nat()), fc.dictionary(fc.string(), fc.nat())), (k, v) => assert.throws(() => read({ [k]: v }), new RegExp(k)));
});

test('per_format は、そのサイズだけに、書いた項目だけを重ねる', () => {
  const part = fc.record({ headline: anyText(), sub: anyText(), cta: anyText(), overrides: fc.record({ size: fc.nat(200), tracking: real(0, 1) }, { requiredKeys: [], noNullPrototype: true }).map((headline) => ({ text: { headline } })) }, { requiredKeys: [], noNullPrototype: true });
  const name = fc.constantFrom(...Object.keys(FORMATS));
  check(300, part, part, name, name, (base, own, a, b) => {
    const src = { ...base, per_format: { [a]: own } }, before = structuredClone(src), got = jobFor(src, a);
    assert.deepEqual(src, before);
    for (const k of ['headline', 'sub', 'cta']) assert.equal(got[k], own[k] ?? base[k]);
    assert.deepEqual(got.overrides?.text?.headline ?? {}, { ...base.overrides?.text?.headline, ...own.overrides?.text?.headline });
    if (b !== a) assert.deepEqual(jobFor(src, b), base);
  });
  check(100, amount, amount, (value, was) => assert.deepEqual(readJob(jobFor({ image: 'a', price: `${value}円`, per_format: { ogp: { price: { was: `${was}円` } } } }, 'ogp')).price, { value, unit: '円', was: `${was}円` }));
  check(100, oddKey.filter((k) => !Object.hasOwn(FORMATS, k) && !/^\d+x\d+$/.test(k)), (k) => assert.throws(() => checkPerFormat({ [k]: {} }, resolveFormat), /format/));
  for (const k of ['style', 'format', 'quality', 'out', 'per_format']) assert.throws(() => checkPerFormat({ ogp: { [k]: 'x' } }, resolveFormat), new RegExp(k));
});

test('サイズは、対応する範囲だけを受け付け、どの範囲でも配置が決まる', () => {
  const layouts = fc.subarray(['tall', 'square', 'story', 'reel', 'wide'], { minLength: 1 }).map((ks) => Object.fromEntries(ks.map((k) => [k, { k }])));
  check(500, fc.integer({ min: 1, max: 7000 }), fc.integer({ min: 1, max: 7000 }), layouts, (w, h, ls) => {
    const ok = Math.min(w, h) >= 200 && Math.max(w, h) <= 6000 && w / h <= 2.6 && w / h >= 0.4;
    if (!ok) return void assert.throws(() => resolveFormat(`${w}x${h}`), /サイズ|縦横比/);
    const f = resolveFormat(`${w}x${h}`), p = pickLayout(ls, f);
    assert.deepEqual(f.size, [w, h]);
    assert.equal(p.layout, ls[p.key]);
  });
  check(200, oddKey.filter((k) => !Object.hasOwn(FORMATS, k) && !/^\d+x\d+$/.test(k)), (k) => assert.throws(() => resolveFormat(k), /format/));
});

test('写真の切り抜き枠は、写真の中に収まり、出力と同じ縦横比で、focus を含む', () => {
  const px = fc.integer({ min: 1, max: 4000 }), at = fc.tuple(real(0, 1), real(0, 1));
  check(500, px, px, px, px, at, at, real(1, 5), (iw, ih, w, h, focus, subjectAt, zoom) => {
    const c = cropWindow({ width: iw, height: ih }, w, h, { focus, subjectAt, zoom }), e = 1e-6 * (iw + ih);
    assert.ok(c.x >= -e && c.y >= -e && c.x + c.w <= iw + e && c.y + c.h <= ih + e);
    near(c.w * h, c.h * w, 1e-6 * c.h * w);
    const [fx, fy] = [focus[0] * iw, focus[1] * ih];
    assert.ok(fx >= c.x - e && fx <= c.x + c.w + e && fy >= c.y - e && fy <= c.y + c.h + e);
  });
});

test('色の読み書きは元に戻り、明暗差は向きによらない', () => {
  check(200, hex, hex, (a, b) => {
    assert.equal(toHex(parse(a.toUpperCase())), a);
    const [x, y] = [lum(parse(a)), lum(parse(b))];
    assert.equal(ratio(x, y), ratio(y, x));
    assert.ok(ratio(x, y) >= 1 && ratio(x, y) <= 21.01);
  });
  check(200, fc.string().filter((s) => !/^#[0-9a-f]{6}$/i.test(s)), (s) => assert.throws(() => parse(s), /RRGGBB/));
});

test('スタイルの重ね合わせは、元を変えず、null で取り除き、書いていない値を残す', () => {
  const tree = fc.letrec((t) => ({ v: fc.oneof({ maxDepth: 3 }, fc.nat(), fc.array(fc.nat(), { maxLength: 3 }), t('o')), o: fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd'), t('v'), { noNullPrototype: true }) })).o;
  check(300, tree, tree, fc.constantFrom('a', 'b', 'c', 'd'), (a, b, k) => {
    const [x, y] = [structuredClone(a), structuredClone(b)], m = merge(a, b);
    assert.deepEqual([a, b], [x, y]);
    assert.deepEqual(merge(m, b), m);
    assert.deepEqual(merge(a, {}), { ...a });
    assert.ok(!Object.hasOwn(merge(a, { [k]: null }), k));
    if (!Object.hasOwn(b, k)) assert.deepEqual(m[k], a[k]);
  });
});
