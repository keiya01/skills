// 動きの指定を読む: 動きのテーマ(motions/*.json)と、要素ごとの animate
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { ROOT, USER_DIR, merge, readJson } from '../style.js';
import { CONTENT_KEYS } from '../check.js';
import { applyKeyframes, applyStates, parseAnimation, parseKeyframes, parseOrigin, parseStyle, parseTransition, progress, seconds } from './css.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const dirs = (base) => [...(base ? [join(base, 'motions')] : []), resolve('motions'), join(USER_DIR, 'motions'), join(ROOT, 'motions')];
const KEYS = ['extends', 'label', 'description', 'use_for', 'keyframes', 'transitions', 'transition', 'animate', '$comment'];

export function listMotions(base) {
  const m = new Map();
  for (const d of dirs(base)) if (existsSync(d)) for (const f of readdirSync(d).filter((f) => f.endsWith('.json') && f !== 'base.json').sort()) {
    const name = f.slice(0, -5);
    if (!m.has(name)) try { const { label, description, use_for } = readJson(join(d, f)); m.set(name, { name, label, description, use_for, path: join(d, f) }); } catch { /* 壊れたファイルは一覧に出さない */ }
  }
  return [...m.values()];
}

function load(src, base, seen = []) {
  let o = src;
  if (typeof src === 'string') {
    const path = src.endsWith('.json') ? (isAbsolute(src) ? src : resolve(base ?? '.', src)) : dirs(base).map((d) => join(d, `${src}.json`)).find((p) => existsSync(p) && !seen.includes(p));
    if (!path || seen.includes(path)) throw new Error(`動きのテーマ "${src}" はありません。使えるもの: ${listMotions(base).map((m) => m.name).join(' / ')}`);
    o = readJson(path); seen = [...seen, path];
    if (src.endsWith('.json')) base = dirname(path);
  }
  if (!isObj(o)) throw new Error('motion はテーマの名前か、{ } の形で指定してください');
  for (const k of Object.keys(o)) if (!KEYS.includes(k)) throw new Error(`motion に "${k}" という項目はありません。使えるもの: ${KEYS.slice(0, -1).join(', ')}`);
  return o.extends ? merge(load(o.extends, base, seen), o) : o;
}

/** テーマと、動画の指定にある keyframes / transitions を合わせる */
export function loadMotion(src, base, extra = {}) {
  const common = readJson(join(ROOT, 'motions', 'base.json')), own = load(src ?? 'shizuka', base);
  const raw = { ...common.keyframes, ...own.keyframes, ...extra.keyframes };
  const frames = new Map(Object.entries(raw).filter(([, v]) => v).map(([k, v]) => [k, parseKeyframes(v, k)]));
  return { animate: own.animate ?? {}, transition: own.transition ?? 'fade 500ms ease-in-out', transitions: { ...common.transitions, ...own.transitions, ...extra.transitions }, frames };
}

/** "push-left 500ms ease" か {enter, leave, duration, timing} を読む */
export function readTransition(src, motion) {
  if (src === 'none' || src === null) return null;
  let t = src, time, ease;
  if (typeof src === 'string') {
    const name = src.trim().split(/\s+/)[0];
    if (!Object.hasOwn(motion.transitions, name)) throw new Error(`場面の切り替え "${name}" はありません。使えるもの: ${Object.keys(motion.transitions).join(', ')}, none`);
    t = motion.transitions[name];
    const [a] = parseAnimation(`x ${src.trim().slice(name.length) || '500ms'}`, () => true);
    time = a.duration; ease = a.easing;
  } else if (!isObj(src)) throw new Error('transition は "fade 500ms" か {"enter": "...", "leave": "...", "duration": "500ms"} の形で指定してください');
  for (const k of Object.keys(t)) if (!['enter', 'leave', 'duration', 'timing'].includes(k)) throw new Error(`transition に "${k}" という項目はありません(enter / leave / duration / timing)`);
  time ??= seconds(t.duration ?? '500ms', 'transition.duration'); ease ??= t.timing ?? 'ease-in-out';
  if (!(time > 0)) return null;
  const one = (n) => (n ? parseAnimation(`${n} ${time}s ${ease}`, (k) => motion.frames.has(k)) : []);
  return { duration: time, enter: one(t.enter), leave: one(t.leave) };
}

const ALIAS = { text: 'text', shape: 'shapes', box: 'boxes', scrim: 'scrims', layer: 'layers' };
const FIXED = [...CONTENT_KEYS, 'photo', 'video', 'subject', 'product', ...Object.values(ALIAS)];
/** animate の宛先の名前が正しいか確かめる */
export function checkTargets(animate, layers, what = 'animate') {
  if (animate === undefined || animate === null) return;
  if (!isObj(animate)) throw new Error(`${what} は { } の形で指定してください`);
  for (const k of Object.keys(animate)) if (!FIXED.includes(k) && !layers.includes(k) && !/^(shape|box|scrim)-\d+$/.test(k)) throw new Error(`${what} の "${k}" という要素はありません。使えるもの: ${[...FIXED, ...layers].join(', ')}`);
}

const SPEC = ['animation', 'out', 'split', 'stagger', 'transform-origin', 'style', 'states'];
const asSpec = (v) => (v === null || v === 'none' ? {} : typeof v === 'string' ? { animation: v } : v);

/** 要素に当てる指定を選ぶ。要素の名前が、まとめ指定(text など)より優先 */
export const pickFor = ({ name, kind }, o) => (o && Object.hasOwn(o, name) ? o[name] : o && ALIAS[kind] && Object.hasOwn(o, ALIAS[kind]) ? o[ALIAS[kind]] : undefined);

/** 要素1つ分の動き。強い順に、layer 自身 → animate の名前 → animate のまとめ指定 → テーマの名前 → テーマのまとめ指定 */
export function readSpec({ name, kind, own }, animate, motion, scene) {
  const pick = (o) => pickFor({ name, kind }, o);
  const where = `animate.${name}`;
  let spec = asSpec(pick(motion.animate) ?? 'none');
  for (const v of [pick(animate), own]) if (v !== undefined) {
    if (v !== null && typeof v !== 'string' && !isObj(v)) throw new Error(`${where} は "fade-up 600ms" か { } の形で指定してください`);
    // 文字で書いたら丸ごと置き換え、{ } で書いたら書いた項目だけを変える
    spec = isObj(v) ? { ...spec, ...v } : asSpec(v);
  }
  for (const k of Object.keys(spec)) if (!SPEC.includes(k)) throw new Error(`${where} に "${k}" という項目はありません。使えるもの: ${SPEC.join(', ')}`);
  if (spec.split && !['lines', 'chars'].includes(spec.split)) throw new Error(`${where}.split は "lines" か "chars" で指定してください`);
  const has = (k) => motion.frames.has(k);
  const states = (spec.states ?? []).map((s, i) => {
    if (!isObj(s)) throw new Error(`${where}.states は [{"at": "2s", "opacity": 0.5}] の形で指定してください`);
    const { at, transition, ...style } = s;
    return { at: seconds(at, `${where}.states[${i}].at`, scene), transition: parseTransition(transition), style: parseStyle(style, `${where}.states[${i}]`) };
  }).sort((a, b) => a.at - b.at);
  try {
    // 2つ目からは、始まるまで前の動きを隠さないように、始まる前の値を当てない
    const anims = parseAnimation(spec.animation, has, scene).map((a, i) => (i && a.fill === 'both' ? { ...a, fill: 'forwards' } : a));
    // out は、終わりがシーンの終わりに重なるように置く。delay を書いた分だけ早く終わる
    const out = parseAnimation(spec.out, has, scene).map((a) => ({ ...a, delay: scene - a.duration * a.count - a.delay, fill: a.fill === 'both' ? 'forwards' : a.fill }));
    if (out.some((a) => !Number.isFinite(a.delay))) throw new Error('out に infinite は使えません');
    return { given: [motion.animate, animate].some((o) => pick(o) !== undefined) || own !== undefined, anims, out, states, base: spec.style ? parseStyle(spec.style, `${where}.style`) : {}, split: spec.split ?? null, stagger: seconds(spec.stagger ?? 0, `${where}.stagger`), origin: parseOrigin(spec['transform-origin']) };
  } catch (e) { throw new Error(e.message.startsWith(where) ? e.message : `${where}: ${e.message}`); }
}

export function run(anims, frames, t, base = {}) {
  let s = base;
  for (const a of anims) { const p = progress(a, t); if (p !== null) s = applyKeyframes(frames.get(a.name), p, a.ease, s); }
  return s;
}
/** 要素全体にかかる見え方(style・states・out) */
export const outer = (spec, frames, t) => run(spec.out, frames, t, applyStates(spec.states, t, spec.base));
/** 出てくる動き。i は、分けた文字や行の番号 */
export const inner = (spec, frames, t, i = 0) => run(spec.anims, frames, t - i * spec.stagger);

/** つながらない値の組み合わせがないか、全部のコマの値を先に求めて確かめる。描かないので、すぐ終わる */
export function checkSpec(name, spec, frames, duration, fps) {
  if (!spec.anims.length && !spec.out.length && !spec.states.length) return;
  try { for (let n = 0; n < Math.round(duration * fps); n++) { outer(spec, frames, n / fps); inner(spec, frames, n / fps); } } catch (e) { throw new Error(`animate.${name}: ${e.message}`); }
}

/** 動きの中でいちばん大きくなる倍率。先に大きく描いておき、拡大してもぼやけないようにする */
export function maxScale(spec, frames) {
  const of = (s) => [s.scale, ...(s.transform ?? [])].filter((f) => f?.fn === 'scale').reduce((a, f) => a * Math.max(Math.abs(f.args[0][0]), Math.abs(f.args[1][0])), 1);
  const track = (a) => Math.max(1, ...['transform', 'scale'].flatMap((k) => (frames.get(a.name)[k] ?? []).map((f) => (f.v ? of({ [k]: f.v }) : 1))));
  const whole = Math.max(of(spec.base), ...spec.states.map((s) => of(s.style)));
  return Math.min(3, whole * Math.max(1, ...spec.anims.map(track)) * Math.max(1, ...spec.out.map(track)));
}
