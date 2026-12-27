// CSS の animation / transition / @keyframes と同じ書き方を読み、ある時刻での値を求める
const NUM = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** かっこの中を守りながら、区切り文字で分ける */
export function split(src, sep) {
  const out = []; let depth = 0, cur = '';
  for (const c of String(src)) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth < 0) break;
    if (!depth && (sep === ' ' ? /\s/.test(c) : c === sep)) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (depth) throw new Error(`かっこの数が合いません: ${src}`);
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// ---------- 時間
/** "600ms" "1.2s" を秒にする。数だけなら秒。scene は、そのシーンの長さ */
export function seconds(v, what = '時間', scene) {
  if (Number.isFinite(v)) return v;
  if (v === 'scene' && scene !== undefined) return scene;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)$/.exec(String(v).trim());
  if (!m) throw new Error(`${what} は "600ms" や "1.2s" の形で指定してください: ${JSON.stringify(v)}`);
  return m[2] === 'ms' ? +m[1] / 1000 : +m[1];
}
const isTime = (s) => s === 'scene' || /^[+-]?(\d+\.?\d*|\.\d+)(ms|s)$/.test(s);

// ---------- イージング
const NAMED = { ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };
function bezier(x1, y1, x2, y2) {
  const at = (a, b, t) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 40; i++) { const v = at(x1, x2, t); if (Math.abs(v - x) < 1e-7) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return at(y1, y2, t);
  };
}
const isEasing = (s) => s === 'linear' || s === 'step-start' || s === 'step-end' || Object.hasOwn(NAMED, s) || /^(cubic-bezier|steps|linear)\(/.test(s);

export function easing(src = 'ease') {
  const s = String(src).trim(), bad = () => new Error(`イージング "${src}" は使えません。linear / ease / ease-in / ease-out / ease-in-out / cubic-bezier(x1, y1, x2, y2) / steps(n, end) / linear(0, 0.5 30%, 1)`);
  if (s === 'linear') return (x) => x;
  if (Object.hasOwn(NAMED, s)) return bezier(...NAMED[s]);
  if (s === 'step-start') return easing('steps(1, start)');
  if (s === 'step-end') return easing('steps(1, end)');
  const m = /^([a-z-]+)\((.*)\)$/s.exec(s);
  if (!m) throw bad();
  const args = split(m[2], ',');
  if (m[1] === 'cubic-bezier') {
    const n = args.map(Number);
    if (n.length !== 4 || !n.every(Number.isFinite) || n[0] < 0 || n[0] > 1 || n[2] < 0 || n[2] > 1) throw bad();
    return bezier(...n);
  }
  if (m[1] === 'steps') {
    const n = Number(args[0]), pos = args[1] ?? 'end';
    if (!Number.isInteger(n) || n < 1 || !['start', 'end', 'jump-start', 'jump-end', 'jump-none', 'jump-both'].includes(pos) || (pos === 'jump-none' && n < 2)) throw bad();
    const up = pos === 'start' || pos === 'jump-start' || pos === 'jump-both' ? 1 : 0, all = pos === 'jump-none' ? n - 1 : pos === 'jump-both' ? n + 1 : n;
    return (x) => clamp((Math.floor(clamp(x, 0, 1) * n + 1e-9) + up) / all, 0, 1);
  }
  if (m[1] === 'linear' && args.length > 1) {
    const pts = [];
    for (const a of args) {
      const w = a.split(/\s+/), v = Number(w[0]), at = w.slice(1).map((p) => (/^-?[\d.]+%$/.test(p) ? parseFloat(p) / 100 : NaN));
      if (!Number.isFinite(v) || at.some(Number.isNaN) || at.length > 2) throw bad();
      if (at.length) for (const p of at) pts.push([v, p]); else pts.push([v, null]);
    }
    pts[0][1] ??= 0; pts.at(-1)[1] ??= 1;
    for (let i = 1, top = pts[0][1]; i < pts.length; i++) if (pts[i][1] !== null) top = pts[i][1] = Math.max(top, pts[i][1]);
    for (let i = 1; i < pts.length; i++) if (pts[i][1] === null) { let j = i; while (pts[j][1] === null) j++; const a = pts[i - 1][1]; for (let k = i, n = j - i + 1; k < j; k++) pts[k][1] = a + ((pts[j][1] - a) * (k - i + 1)) / n; }
    return (x) => { let i = 0; while (i < pts.length - 2 && x >= pts[i + 1][1]) i++; const [a, b] = [pts[i], pts[i + 1]], w = b[1] - a[1]; return w > 0 ? a[0] + ((b[0] - a[0]) * (x - a[1])) / w : b[0]; };
  }
  throw bad();
}

// ---------- animation の一括指定
/** "fade-up 600ms ease-out 200ms" を読む。CSSと違い、fill は both が既定(出番の前に見えてしまうのを防ぐ) */
export function parseAnimation(src, has, scene) {
  if (src === null || src === undefined || src === 'none') return [];
  return split(src, ',').map((one) => {
    const a = { duration: null, delay: null, easing: 'ease', count: 1, direction: 'normal', fill: 'both', name: null };
    for (const w of split(one, ' ')) {
      if (isTime(w)) { if (a.duration === null) a.duration = seconds(w, '', scene); else if (a.delay === null) a.delay = seconds(w, '', scene); else throw new Error(`時間が3つあります: ${one}`); }
      else if (isEasing(w)) a.easing = w;
      else if (w === 'infinite') a.count = Infinity;
      else if (/^\d+(\.\d+)?$/.test(w)) a.count = +w;
      else if (['normal', 'reverse', 'alternate', 'alternate-reverse'].includes(w)) a.direction = w;
      else if (['forwards', 'backwards', 'both'].includes(w)) a.fill = w;
      else if (a.name === null) a.name = w;
      else throw new Error(`"${w}" を読み取れません: ${one}`);
    }
    if (!a.name || !has(a.name)) throw new Error(`動き "${a.name ?? one}" はありません。sokyu motions で一覧を見るか、keyframes に定義してください`);
    if (a.duration === null || !(a.duration >= 0)) throw new Error(`動きの長さがありません: ${one}(例: ${a.name} 600ms ease-out)`);
    return { ...a, delay: a.delay ?? 0, ease: easing(a.easing) };
  });
}

/** 時刻 t(秒)での、1回分の進み具合 0〜1。動いていなければ null */
export function progress(a, t) {
  const x = t - a.delay, end = a.duration * a.count;
  let it, p;
  if (x < 0) { if (a.fill !== 'both' && a.fill !== 'backwards') return null; it = 0; p = 0; }
  else if (x >= end) {
    if (a.fill !== 'both' && a.fill !== 'forwards') return null;
    if (a.count === 0) { it = 0; p = 0; }
    else { p = a.count % 1 || 1; it = Math.ceil(a.count) - 1; if (!Number.isFinite(a.count)) { it = 0; p = 1; } }
  } else { const q = x / a.duration; it = Math.floor(q); p = q - it; }
  const back = a.direction === 'reverse' || (a.direction === 'alternate' && it % 2) || (a.direction === 'alternate-reverse' && !(it % 2));
  return back ? 1 - p : p;
}

// ---------- 値
const LENGTH = 'length', ANGLE = 'angle', NUMBER = 'number', RATIO = 'ratio';
/** 長さは [px, 幅や高さに対する割合, vw, vh] の和として持ち、単位が違っても補間できるようにする */
function value(src, type) {
  const m = NUM.exec(src), unit = m ? src.slice(m[0].length) : '', n = m ? Number(m[0]) : NaN;
  const bad = () => new Error(`"${src}" は使えません(${{ length: '例: 20px, 50%, 10vw', angle: '例: 12deg', number: '例: 1.2', ratio: '例: 1.2 か 120%' }[type]})`);
  if (!m) throw bad();
  if (type === LENGTH) { const i = { px: 0, '%': 1, vw: 2, vh: 3 }[unit] ?? (n === 0 && !unit ? 0 : -1); if (i < 0) throw bad(); const v = [0, 0, 0, 0]; v[i] = i ? n / 100 : n; return v; }
  if (type === ANGLE) { const k = { deg: 1, turn: 360, rad: 180 / Math.PI }[unit] ?? (n === 0 && !unit ? 1 : 0); if (!k) throw bad(); return [n * k]; }
  if (unit === '%' && type === RATIO) return [n / 100];
  if (unit) throw bad();
  return [n];
}
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

const FN = {
  transform: {
    translate: [LENGTH, LENGTH], scale: [NUMBER, NUMBER], rotate: [ANGLE], skew: [ANGLE, ANGLE],
    translateX: ['translate', 0], translateY: ['translate', 1], scaleX: ['scale', 0], scaleY: ['scale', 1], skewX: ['skew', 0], skewY: ['skew', 1],
  },
  filter: { blur: [LENGTH], brightness: [RATIO], contrast: [RATIO], saturate: [RATIO], grayscale: [RATIO], sepia: [RATIO] },
};
const REST = { translate: '0px', scale: '1', rotate: '0deg', skew: '0deg', blur: '0px', brightness: '1', contrast: '1', saturate: '1', grayscale: '0', sepia: '0' };

/** transform と filter を [{fn, args}] にする */
function functions(src, kind) {
  if (src === 'none') return [];
  return split(src, ' ').map((f) => {
    const m = /^([a-zA-Z]+)\((.*)\)$/s.exec(f), table = FN[kind];
    if (!m || !Object.hasOwn(table, m[1])) throw new Error(`${kind} に "${f}" は使えません。使えるもの: ${Object.keys(table).map((k) => `${k}()`).join(', ')}`);
    let fn = m[1], spec = table[fn], raw = split(m[2], ',');
    if (typeof spec[0] === 'string' && Object.hasOwn(table, spec[0])) { // translateX などは2つの値の形にそろえる
      if (raw.length !== 1) throw new Error(`${f} の値は1つにしてください`);
      const one = raw[0]; fn = spec[0]; raw = [REST[fn], REST[fn]]; raw[spec[1]] = one; spec = table[fn];
    }
    if (!raw.length || raw.length > spec.length) throw new Error(`${f} の値の数が違います`);
    const args = spec.map((t, i) => value(raw[i] ?? (fn === 'scale' ? raw[0] : REST[fn]), t));
    return { fn, args };
  });
}
const rest = (fn, kind) => ({ fn, args: FN[kind][fn].map((t) => value(REST[fn], t)) });

function clipPath(src) {
  if (src === 'none') return null;
  const m = /^(inset|circle|polygon)\((.*)\)$/s.exec(src);
  if (!m) throw new Error(`clip-path "${src}" は使えません。inset(上 右 下 左 round 半径) / circle(半径 at x y) / polygon(x y, ...)`);
  if (m[1] === 'polygon') { const p = split(m[2], ',').map((q) => split(q, ' ')); if (p.length < 3 || p.some((q) => q.length !== 2)) throw new Error(`polygon は "x y" を3つ以上、カンマで区切ってください: ${src}`); return { fn: 'polygon', args: p.flat().map((v) => value(v, LENGTH)) }; }
  if (m[1] === 'circle') { const w = split(m[2], ' '), i = w.indexOf('at'); const r = i < 0 ? w : w.slice(0, i), at = i < 0 ? ['50%', '50%'] : w.slice(i + 1); if (r.length !== 1 || at.length !== 2) throw new Error(`circle は circle(50% at 50% 50%) の形にしてください: ${src}`); return { fn: 'circle', args: [...r, ...at].map((v) => value(v, LENGTH)) }; }
  const w = split(m[2], ' '), i = w.indexOf('round'), e = i < 0 ? w : w.slice(0, i), r = i < 0 ? ['0px'] : w.slice(i + 1);
  if (!e.length || e.length > 4 || r.length !== 1) throw new Error(`inset は inset(0 100% 0 0 round 20px) の形にしてください: ${src}`);
  return { fn: 'inset', args: [e[0], e[1] ?? e[0], e[2] ?? e[0], e[3] ?? e[1] ?? e[0], r[0]].map((v) => value(v, LENGTH)) };
}

const pair = (s, type) => { const w = split(s, ' '); if (!w.length || w.length > 2) throw new Error(`値は1つか2つにしてください: ${s}`); return w.map((v) => value(v, type)); };
const listMix = (kind) => (a, b, t) => {
  const n = Math.max(a.length, b.length), out = [];
  for (let i = 0; i < n; i++) {
    const p = a[i] ?? rest(b[i].fn, kind), q = b[i] ?? rest(a[i].fn, kind);
    if (p.fn !== q.fn) throw new Error(`${kind} の関数の並びが途中で変わっています(${p.fn} と ${q.fn})。同じ並びで書いてください`);
    out.push({ fn: p.fn, args: p.args.map((v, k) => mix(v, q.args[k], t)) });
  }
  return out;
};
const FULL = { inset: ['0px', '0px', '0px', '0px', '0px'] };
export const PROPS = {
  opacity: { base: [1], parse: (s) => value(String(s), RATIO), mix },
  transform: { base: [], parse: (s) => functions(s, 'transform'), mix: listMix('transform') },
  filter: { base: [], parse: (s) => functions(s, 'filter'), mix: listMix('filter') },
  translate: { base: null, parse: (s) => (s === 'none' ? null : ((p) => ({ fn: 'translate', args: [p[0], p[1] ?? [0, 0, 0, 0]] }))(pair(s, LENGTH))) },
  scale: { base: null, parse: (s) => (s === 'none' ? null : ((p) => ({ fn: 'scale', args: [p[0], p[1] ?? p[0]] }))(pair(String(s), RATIO))) },
  rotate: { base: null, parse: (s) => (s === 'none' ? null : { fn: 'rotate', args: [value(s, ANGLE)] }) },
  'clip-path': { base: null, parse: clipPath, mix(a, b, t) {
    if (!a && !b) return null;
    const none = (o) => { if (!FULL[o.fn]) throw new Error('clip-path の none は inset() とだけつなげます。circle(100%) などで書いてください'); return { fn: o.fn, args: FULL[o.fn].map((v) => value(v, LENGTH)) }; };
    a ??= none(b); b ??= none(a);
    if (a.fn !== b.fn || a.args.length !== b.args.length) throw new Error(`clip-path の形が途中で変わっています(${a.fn} と ${b.fn})`);
    return { fn: a.fn, args: a.args.map((v, i) => mix(v, b.args[i], t)) };
  } },
};
for (const k of ['translate', 'scale', 'rotate']) PROPS[k].mix = (a, b, t) => { if (!a && !b) return null; const p = a ?? rest(k, 'transform'), q = b ?? rest(k, 'transform'); return { fn: k, args: p.args.map((v, i) => mix(v, q.args[i], t)) }; };

/** { opacity: 0, transform: "..." } を読む。camelCase の名前も受け取る */
export function parseStyle(o, where) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`${where} は {"opacity": 0} の形で指定してください`);
  const out = {};
  for (const [k0, v] of Object.entries(o)) {
    const k = k0 === 'clipPath' ? 'clip-path' : k0;
    if (!Object.hasOwn(PROPS, k)) throw new Error(`${where} に "${k0}" は使えません。使えるもの: ${Object.keys(PROPS).join(', ')}`);
    try { out[k] = PROPS[k].parse(typeof v === 'number' ? String(v) : String(v).trim()); } catch (e) { throw new Error(`${where}.${k0}: ${e.message}`); }
  }
  return out;
}

/** @keyframes にあたる定義を [{at, style, ease}] にする */
export function parseKeyframes(def, name) {
  if (!def || typeof def !== 'object' || Array.isArray(def)) throw new Error(`keyframes.${name} は {"from": {...}, "to": {...}} の形で指定してください`);
  const at = new Map();
  for (const [sel, body] of Object.entries(def)) {
    if (sel === '$comment') continue;
    if (!body || typeof body !== 'object') throw new Error(`keyframes.${name}.${sel} は { } の形で指定してください`);
    const { 'animation-timing-function': e, ...style } = body, s = parseStyle(style, `keyframes.${name}.${sel}`);
    for (const p of split(sel, ',')) {
      const v = p === 'from' ? 0 : p === 'to' ? 1 : /^\d+(\.\d+)?%$/.test(p) ? parseFloat(p) / 100 : NaN;
      if (!(v >= 0 && v <= 1)) throw new Error(`keyframes.${name} の "${p}" は from / to / 0%〜100% で書いてください`);
      const old = at.get(v);
      at.set(v, { at: v, style: { ...old?.style, ...s }, ease: e ? easing(e) : old?.ease ?? null });
    }
  }
  const list = [...at.values()].sort((a, b) => a.at - b.at), tracks = {};
  for (const f of list) for (const [k, v] of Object.entries(f.style)) (tracks[k] ??= []).push({ at: f.at, v, ease: f.ease });
  // つながらない値の組み合わせは、書き出しの途中ではなく、読み込んだときに知らせる
  for (const [k, tr] of Object.entries(tracks)) for (let i = 1; i < tr.length; i++) try { PROPS[k].mix(tr[i - 1].v, tr[i].v, 0.5); } catch (e) { throw new Error(`keyframes.${name}: ${e.message}`); }
  return tracks;
}

/** 進み具合 p での値を base に重ねる */
export function applyKeyframes(tracks, p, ease, base) {
  const out = { ...base };
  for (const [k, tr] of Object.entries(tracks)) {
    const under = base[k] ?? PROPS[k].base;
    const list = [...(tr[0].at > 0 ? [{ at: 0, v: under, ease: null }] : []), ...tr, ...(tr.at(-1).at < 1 ? [{ at: 1, v: under, ease: null }] : [])];
    let i = 0;
    while (i < list.length - 2 && p >= list[i + 1].at) i++;
    const a = list[i], b = list[i + 1] ?? a, w = b.at - a.at;
    out[k] = w > 0 ? PROPS[k].mix(a.v, b.v, (a.ease ?? ease)((p - a.at) / w)) : b.v;
  }
  return out;
}

/** transition: "opacity 300ms ease, transform 1s" */
export function parseTransition(src = 'all 400ms ease') {
  return split(src, ',').map((one) => {
    const r = { prop: 'all', duration: null, delay: 0, ease: easing('ease') };
    let n = 0;
    for (const w of split(one, ' ')) {
      if (isTime(w) && w !== 'scene') { if (n++) r.delay = seconds(w); else r.duration = seconds(w); }
      else if (isEasing(w)) r.ease = easing(w);
      else if (w === 'all' || Object.hasOwn(PROPS, w)) r.prop = w;
      else throw new Error(`transition の "${w}" を読み取れません`);
    }
    return { ...r, duration: r.duration ?? 0 };
  });
}
/** states を順に切り替える。切り替えの途中で次が来たら、そのときの値から続ける */
export function applyStates(states, t, base) {
  const now = {}; // 項目ごとに、どの値からどの値へ、いつ動くか
  const read = (k, time) => {
    const m = now[k];
    if (!m) return base[k] ?? PROPS[k].base;
    const x = time - m.start, p = x < 0 ? 0 : m.duration ? Math.min(1, x / m.duration) : 1;
    return p >= 1 ? m.to : PROPS[k].mix(m.from, m.to, m.ease(p));
  };
  for (const s of states) {
    if (s.at > t) break;
    for (const [k, to] of Object.entries(s.style)) {
      const tr = s.transition.findLast((q) => q.prop === k || q.prop === 'all') ?? { duration: 0, delay: 0 };
      now[k] = { from: read(k, s.at), to, start: s.at + tr.delay, duration: tr.duration, ease: tr.ease };
    }
  }
  return { ...base, ...Object.fromEntries(Object.keys(now).map((k) => [k, read(k, t)])) };
}

// ---------- 描画
/** box: 要素の範囲 {x, y, w, h}、view: 画面 {w, h, px}(px は 1px の大きさ) */
const len = (v, base, view) => v[0] * view.px + v[1] * base + v[2] * view.w + v[3] * view.h;
export function parseOrigin(src = '50% 50%') {
  const word = { left: '0%', right: '100%', top: '0%', bottom: '100%', center: '50%' };
  let w = split(src, ' ');
  if (w.length === 1) w = /top|bottom/.test(w[0]) ? ['50%', w[0]] : [w[0], '50%'];
  if (/top|bottom/.test(w[0]) || /left|right/.test(w[1])) w = [w[1], w[0]];
  return w.map((v) => value(word[v] ?? v, LENGTH));
}

/** 要素の範囲を画面に置く変形 [a, b, c, d, e, f] */
export function matrix(style, box, view, origin) {
  const ox = box.x + len(origin[0], box.w, view), oy = box.y + len(origin[1], box.h, view);
  let m = [1, 0, 0, 1, ox, oy];
  const by = (a, b, c, d, e, f) => { m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; };
  const rad = (v) => (v[0] * Math.PI) / 180;
  for (const { fn, args } of [style.translate, style.rotate, style.scale, ...(style.transform ?? [])].filter(Boolean)) {
    if (fn === 'translate') by(1, 0, 0, 1, len(args[0], box.w, view), len(args[1], box.h, view));
    else if (fn === 'scale') by(args[0][0], 0, 0, args[1][0], 0, 0);
    else if (fn === 'rotate') { const r = rad(args[0]); by(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); }
    else by(1, Math.tan(rad(args[1])), Math.tan(rad(args[0])), 1, 0, 0);
  }
  by(1, 0, 0, 1, -ox, -oy);
  return m;
}
const still = (style) => !['translate', 'rotate', 'scale'].some((k) => style[k]) && !style.transform?.length;

const opacityOf = (s) => clamp(s.opacity?.[0] ?? 1, 0, 1);
/** 文字として読める見え方か(透けていない・ぼけていない・切り取られていない) */
export function readable(s, view) {
  if (opacityOf(s) < 0.9 || (s.filter ?? []).some((f) => f.fn === 'blur' && len(f.args[0], 0, view) > 1)) return false;
  const c = s['clip-path'];
  return !c || (c.fn === 'inset' && c.args.slice(0, 4).every((a) => len(a, 100, view) <= 2));
}

/** style の状態で draw() を呼ぶ */
export function paintWith(ctx, style, box, view, origin, draw) {
  if (opacityOf(style) < 0.002) return;
  ctx.save();
  if (!still(style)) {
    const m = matrix(style, box, view, origin);
    if (Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-6) { ctx.restore(); return; } // つぶれて見えない
    ctx.transform(...m);
  }
  const c = style['clip-path'];
  if (c) {
    const L = (v, b) => len(v, b, view), { x, y, w, h } = box;
    ctx.beginPath();
    if (c.fn === 'inset') { const [t, r, b, l, round] = c.args, W = w - L(l, w) - L(r, w), H = h - L(t, h) - L(b, h); if (W <= 0 || H <= 0) { ctx.restore(); return; } ctx.roundRect(x + L(l, w), y + L(t, h), W, H, Math.max(0, Math.min(L(round, Math.min(w, h)), W / 2, H / 2))); }
    else if (c.fn === 'circle') { const r = L(c.args[0], Math.hypot(w, h) / Math.SQRT2); if (r <= 0) { ctx.restore(); return; } ctx.arc(x + L(c.args[1], w), y + L(c.args[2], h), r, 0, Math.PI * 2); }
    else { for (let i = 0; i < c.args.length; i += 2) ctx.lineTo(x + L(c.args[i], w), y + L(c.args[i + 1], h)); ctx.closePath(); }
    ctx.clip();
  }
  ctx.globalAlpha *= opacityOf(style);
  const f = (style.filter ?? []).filter((q) => Math.abs(q.args[0][0] - parseFloat(REST[q.fn])) > 1e-4);
  if (f.length) ctx.filter = f.map((q) => `${q.fn}(${q.fn === 'blur' ? `${Math.max(0, len(q.args[0], 0, view)).toFixed(3)}px` : Math.max(0, q.args[0][0]).toFixed(4)})`).join(' ');
  draw();
  ctx.restore();
}
