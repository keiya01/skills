// 動きの計算: CSS と同じ書き方で、つながりのよい値になるか
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fc, runs, real } from './support/gen.js';
import { applyKeyframes, applyStates, easing, matrix, parseAnimation, parseKeyframes, parseOrigin, parseStyle, parseTransition, progress, seconds, split } from '../src/video/css.js';
import { listMotions, loadMotion, readSpec, readTransition, run } from '../src/video/motion.js';

const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const view = { w: 1080, h: 1920, px: 1 }, box = { x: 100, y: 200, w: 400, h: 100 }, mid = parseOrigin();
const unit = real(0, 1), curve = fc.tuple(unit, real(-1, 2), unit, real(-1, 2)).map((c) => `cubic-bezier(${c.map((v) => v.toFixed(4)).join(', ')})`);
const steps = fc.tuple(fc.integer({ min: 2, max: 9 }), fc.constantFrom('jump-end', 'jump-start', 'jump-none', 'jump-both')).map(([n, p]) => `steps(${n}, ${p})`);

test('イージングは 0 で始まり 1 で終わる', () => {
  check(200, fc.oneof(curve, fc.constantFrom('linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear(0, 0.7 40%, 1)')), (e) => { near(easing(e)(0), 0); near(easing(e)(1), 1); });
});
test('cubic-bezier は、媒介変数で求めた曲線上の点を通る', () => {
  check(200, unit, real(-1, 2), unit, real(-1, 2), real(0.02, 0.98), (x1, y1, x2, y2, t) => {
    const at = (a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3, f = easing(`cubic-bezier(${x1.toFixed(6)}, ${y1.toFixed(6)}, ${x2.toFixed(6)}, ${y2.toFixed(6)})`);
    const slope = 3 * x1 * (1 - t) * (1 - 3 * t) + 3 * x2 * t * (2 - 3 * t) + 3 * t * t;
    fc.pre(slope > 0.05); // ほぼ垂直な所では、x のわずかな差で y が大きく変わる
    near(f(at(x1, x2)), at(y1, y2), 1e-3);
  });
});
test('steps は、決めた段数の値だけを、下がらずに返す', () => {
  check(100, steps, fc.array(unit, { minLength: 2, maxLength: 20 }), (e, xs) => { const v = xs.sort((a, b) => a - b).map(easing(e)); assert.ok(v.every((q, i) => q >= 0 && q <= 1 && (!i || q >= v[i - 1]))); assert.ok(new Set(v.map((q) => q.toFixed(6))).size <= +/\d/.exec(e)[0] + 1); });
});
test('animation の一括指定は、時間以外の語順を問わず同じ意味になる', () => {
  const words = fc.record({ d: fc.integer({ min: 1, max: 5000 }), w: fc.integer({ min: 0, max: 3000 }), e: fc.oneof(curve, steps), n: fc.constantFrom('infinite', '2', '1.5'), dir: fc.constantFrom('reverse', 'alternate'), fill: fc.constantFrom('forwards', 'backwards', 'both') });
  check(100, words, fc.array(fc.nat(100), { minLength: 5, maxLength: 5 }), (q, order) => {
    const rest = ['fade-in', q.e, q.n, q.dir, q.fill].map((v, i) => [order[i], v]).sort((a, b) => a[0] - b[0]).map((v) => v[1]);
    rest.splice(order[0] % 6, 0, `${q.d}ms`, `${q.w / 1000}s`);
    const [a] = parseAnimation(rest.join(' '), (n) => n === 'fade-in');
    assert.deepEqual([a.name, a.duration, a.delay, a.easing, a.count, a.direction, a.fill], ['fade-in', q.d / 1000, q.w / 1000, q.e, q.n === 'infinite' ? Infinity : +q.n, q.dir, q.fill]);
  });
});
test('進み具合は 0〜1 に収まり、fill がないときは出番の前後で値を持たない', () => {
  check(300, real(0.05, 4), real(0, 3), fc.constantFrom('1', '2', '2.5', 'infinite'), fc.constantFrom('normal', 'reverse', 'alternate', 'alternate-reverse'), real(-1, 20), (d, w, n, dir, t) => {
    const [a] = parseAnimation(`x ${d.toFixed(3)}s ${w.toFixed(3)}s ${n} ${dir} linear`, () => true), p = progress(a, t);
    assert.ok(p >= 0 && p <= 1);
    const q = progress({ ...a, fill: 'none' }, t), end = a.delay + a.duration * a.count;
    assert.equal(q === null, t < a.delay || t >= end);
  });
});
test('keyframes は、決めた時点でその値になり、間はその2つの間の値になる', () => {
  check(200, fc.array(fc.tuple(fc.integer({ min: 1, max: 99 }), unit), { minLength: 1, maxLength: 5 }), unit, unit, unit, (pts, a, b, p) => {
    const def = { from: { opacity: a }, to: { opacity: b }, ...Object.fromEntries(pts.map(([k, v]) => [`${k}%`, { opacity: v }])) }, tr = parseKeyframes(def, 'x'), lin = (x) => x;
    const at = (q) => applyKeyframes(tr, q, lin, {}).opacity[0];
    for (const f of tr.opacity) near(at(f.at), f.v[0]);
    const i = tr.opacity.findLastIndex((f) => f.at <= p), [lo, hi] = [tr.opacity[i], tr.opacity[i + 1] ?? tr.opacity[i]].map((f) => f.v[0]);
    assert.ok(at(p) >= Math.min(lo, hi) - 1e-9 && at(p) <= Math.max(lo, hi) + 1e-9);
  });
});
test('単位の違う長さの間も、画面上の位置としてまっすぐ補間する', () => {
  const len = fc.tuple(fc.integer({ min: -300, max: 300 }), fc.constantFrom('px', '%', 'vw', 'vh')).map((v) => v.join(''));
  check(200, len, len, unit, (a, b, p) => {
    const x = (s) => matrix(s, box, view, mid)[4], tr = parseKeyframes({ from: { transform: `translateX(${a})` }, to: { transform: `translate(${b}, 0)` } }, 'x');
    const [s, e] = [a, b].map((v) => x(parseStyle({ transform: `translateX(${v})` }, 'x')));
    near(x(applyKeyframes(tr, p, (q) => q, {})), s + (e - s) * p, 1e-6);
  });
});
test('拡大と回転をしても、transform-origin の点は動かない', () => {
  check(100, real(0.1, 3), real(-360, 360), fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }), (s, r, ox, oy) => {
    const m = matrix(parseStyle({ transform: `rotate(${r.toFixed(3)}deg) scale(${s.toFixed(3)})` }, 'x'), box, view, parseOrigin(`${ox}% ${oy}%`)), p = [box.x + (box.w * ox) / 100, box.y + (box.h * oy) / 100];
    near(m[0] * p[0] + m[2] * p[1] + m[4], p[0], 1e-6); near(m[1] * p[0] + m[3] * p[1] + m[5], p[1], 1e-6);
  });
});
test('transition の途中で次の状態に変わっても、値が飛ばない', () => {
  const state = fc.tuple(real(0, 3), real(0.2, 2), unit).map(([at, d, v]) => ({ at, transition: parseTransition(`all ${d.toFixed(3)}s linear`), style: parseStyle({ opacity: v }, 'x') }));
  check(200, fc.array(state, { minLength: 1, maxLength: 5 }), real(0, 5), (list, t) => {
    list.sort((a, b) => a.at - b.at);
    const at = (q) => applyStates(list, q, { opacity: [1] }).opacity[0];
    near(at(t), at(t + 1e-4), 1e-3); // いちばん速くて 0.2 秒に 1
    near(at(10), list.at(-1).style.opacity[0]);
  });
});
test('同梱のテーマと場面の切り替えは、すべて読めて、最後は元の見え方に戻る', () => {
  const plainAt = (s) => (s.opacity?.[0] ?? 1) > 0.999 && matrix(s, box, view, mid).every((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) < 1e-6);
  for (const { name } of listMotions()) {
    const m = loadMotion(name);
    for (const k of Object.keys(m.transitions)) { const t = readTransition(`${k} 400ms`, m); assert.ok(plainAt(run(t.enter, m.frames, 0.4)), k); }
    for (const k of Object.keys(m.animate)) { const s = readSpec({ name: k, kind: k }, {}, m, 5); if (k !== 'photo' && s.anims.every((a) => a.count === 1)) assert.ok(plainAt(run(s.anims, m.frames, 5)), `${name}.${k}`); }
  }
});
test('out は、シーンの長さによらず、終わりちょうどに終わる', () => {
  const m = loadMotion('nashi');
  check(50, real(1, 20), fc.integer({ min: 50, max: 900 }), (len, d) => { const s = readSpec({ name: 'sub', kind: 'text' }, { sub: { out: `fade-out ${d}ms linear` } }, m, len), at = (t) => run(s.out, m.frames, t).opacity?.[0] ?? 1; near(at(len), 0); near(at(len - d / 1000 - 0.001), 1); near(at(len - d / 2000), 0.5, 1e-6); });
});
test('書き間違いは、理由を示して止める', () => {
  const m = loadMotion('nashi'), spec = (v) => readSpec({ name: 'headline', kind: 'text' }, { headline: v }, m, 3);
  for (const [v, re] of [['fade-upp 1s', /ありません/], ['fade-up', /長さ/], ['fade-up 1s 2s 3s', /時間/], [{ animation: 'fade-up 1s', splt: 'chars' }, /splt/], [{ style: { left: '3px' } }, /left/], [{ style: { transform: 'move(3px)' } }, /move/], [{ style: { transform: 'translateX(3)' } }, /translateX|"3"/], [{ out: 'pulse 1s infinite' }, /infinite/], ['fade-up 1s cubic-bezier(2, 0, 1, 1)', /イージング/]]) assert.throws(() => spec(v), re, JSON.stringify(v));
  assert.throws(() => parseKeyframes({ from: { transform: 'rotate(3deg)' }, to: { transform: 'scale(2)' } }, 'x'), /並び/);
  assert.throws(() => seconds('3'), /600ms/); assert.throws(() => split('a(b', ' '), /かっこ/);
});
