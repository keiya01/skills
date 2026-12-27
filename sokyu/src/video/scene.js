// 1つのシーン: 静止画と同じ配置で要素を描き、層に分けて、時刻ごとに重ねる
import { writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { render, readable as nearest } from '../render.js';
import { loadPhoto, analyse } from '../photo.js';
import { fromMask, separate, subjectCanvas } from '../adjust.js';
import { lum, parse, ratio, rgba } from '../color.js';
import { Clip, probe } from './ffmpeg.js';
import { matrix, paintWith, parseOrigin, readable } from './css.js';
import { checkSpec, inner, maxScale, outer, readSpec } from './motion.js';

export const isVideo = (p) => /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(p);
let serial = 0;
const temp = (canvas, dir) => { const f = join(dir, `${serial++}.png`); writeFileSync(f, canvas.toBuffer('image/png')); return f; };

/** 色が付いている範囲。何もなければ null */
export function inkBox(canvas) {
  const { width: w, height: h } = canvas, d = new Uint32Array(canvas.getContext('2d').getImageData(0, 0, w, h).data.buffer);
  let l = w, t = -1, r = -1, b = -1;
  for (let y = 0; y < h; y++) {
    const o = y * w; let a = 0, z = w - 1;
    while (a < w && d[o + a] >>> 24 === 0) a++;
    if (a === w) continue;
    while (d[o + z] >>> 24 === 0) z--;
    if (t < 0) t = y;
    b = y; if (a < l) l = a; if (z > r) r = z;
  }
  return t < 0 ? null : { x: l, y: t, w: r - l + 1, h: b - t + 1 };
}
function trim(canvas) {
  const box = inkBox(canvas);
  if (!box) return null;
  const c = createCanvas(box.w, box.h); c.getContext('2d').drawImage(canvas, -box.x, -box.y);
  return { canvas: c, box };
}
const round = (c, b, r) => { c.beginPath(); c.roundRect(b.x, b.y, b.w, b.h, Math.min(r, b.w / 2, b.h / 2)); };

/** 単色か linear-gradient() の背景 */
function paintBackground(ctx, src, W, H) {
  if (/^#[0-9a-f]{6}$/i.test(src)) ctx.fillStyle = src;
  else {
    const m = /^linear-gradient\(\s*(?:(-?[\d.]+)deg\s*,\s*)?(#[0-9a-f]{6}(?:\s*,\s*#[0-9a-f]{6})+)\s*\)$/i.exec(src);
    if (!m) throw new Error(`background は "#RRGGBB" か "linear-gradient(160deg, #RRGGBB, #RRGGBB)" で指定してください: ${src}`);
    const r = (Number(m[1] ?? 180) * Math.PI) / 180, k = (Math.abs(W * Math.sin(r)) + Math.abs(H * Math.cos(r))) / 2, stops = m[2].split(',').map((s) => s.trim());
    const g = ctx.createLinearGradient(W / 2 - Math.sin(r) * k, H / 2 + Math.cos(r) * k, W / 2 + Math.sin(r) * k, H / 2 - Math.cos(r) * k);
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    ctx.fillStyle = g;
  }
  ctx.fillRect(0, 0, W, H);
}

const LAYER = ['name', 'image', 'video', 'at', 'width', 'height', 'radius', 'rotate', 'opacity', 'shadow', 'frame', 'order', 'cutout', 'start', 'speed', 'loop', 'sound', 'volume', 'animate', '$comment'];
export function checkLayer(l, i) {
  const at = `layers[${i}]`, frac = (v) => Number.isFinite(v) && v > 0 && v <= 5;
  if (!l || typeof l !== 'object' || Array.isArray(l)) throw new Error(`${at} は { } の形で指定してください`);
  for (const k of Object.keys(l)) if (!LAYER.includes(k)) throw new Error(`${at} に "${k}" という項目はありません。使えるもの: ${LAYER.slice(0, -1).join(', ')}`);
  if (!l.image === !l.video) throw new Error(`${at} には image か video のどちらか1つを指定してください`);
  if (l.at !== undefined && !(Array.isArray(l.at) && l.at.length === 2 && l.at.every(Number.isFinite))) throw new Error(`${at}.at は中心の位置 [x, y](0〜1)で指定してください`);
  for (const k of ['width', 'height']) if (l[k] !== undefined && !frac(l[k])) throw new Error(`${at}.${k} は画面に対する割合(0〜5)で指定してください`);
  if (l.width && l.height) throw new Error(`${at} の width と height は、どちらか片方だけ指定してください`);
  for (const k of ['radius', 'rotate', 'opacity', 'volume']) if (l[k] !== undefined && !Number.isFinite(l[k])) throw new Error(`${at}.${k} は数で指定してください`);
  if (l.frame !== undefined && !['phone', 'none'].includes(l.frame)) throw new Error(`${at}.frame は "phone" か "none" で指定してください`);
  if (l.order !== undefined && !['back', 'middle', 'front'].includes(l.order)) throw new Error(`${at}.order は "back"(図形の後ろ) / "middle"(文字の後ろ) / "front"(いちばん手前)で指定してください`);
  if (l.cutout && l.video) throw new Error(`${at}: cutout は動画には使えません`);
}

/** 重ねる画像・動画を、枠と影つきの1枚にする */
async function makeLayer(l, i, k, { W, H, fps, filters, warn }) {
  let img, clip = null;
  if (l.video) {
    const info = await probe(l.video);
    if (!info.video) throw new Error(`映像がありません: ${l.video}`);
    img = info;
  } else {
    img = await loadPhoto(l.image);
    if (l.cutout) {
      const opt = l.cutout === true ? {} : l.cutout, cut = opt.mask ? fromMask(img, await loadPhoto(opt.mask)) : separate(img, opt);
      if (cut.quality === 'poor') warn('cutout_failed', `${l.name}: きれいに切り抜けないため、そのまま載せました(${cut.reasons.join('、')})。cutout に subject を指定してください`);
      else {
        if (!['good', 'mask'].includes(cut.quality)) warn('cutout_check', `${l.name}: 切り抜きの輪郭に乱れがあるかもしれません(${cut.reasons.join('、')})。拡大して確かめてください`);
        img = trim(subjectCanvas(img, cut, { tight: true }))?.canvas ?? img;
      }
    } else { const c = createCanvas(img.width, img.height); c.getContext('2d').drawImage(img, 0, 0); img = trim(c)?.canvas ?? c; }
  }
  const px = Math.min(W, H) / 1080, phone = l.frame === 'phone', aspect = img.height / img.width;
  let w = l.width ? l.width * W : l.height ? 0 : 0.5 * W, h;
  // 端末の枠の太さは、画面の幅に対する割合
  const rim = phone ? 0.035 : 0;
  if (w) h = (w * (aspect + rim * 2)) / (1 + rim * 2); else { h = l.height * H; w = (h * (1 + rim * 2)) / (aspect + rim * 2); }
  const at = l.at ?? [0.5, 0.5], box = { x: at[0] * W - w / 2, y: at[1] * H - h / 2, w, h }, screen = w / (1 + rim * 2), edge = rim * screen;
  const K = Math.min(k, Math.max(1, img.width / screen)); // 元の画像より細かくは描かない
  if (screen / img.width > 1.35) warn('layer_lowres', `${l.name}: 元の大きさの${(screen / img.width).toFixed(1)}倍に拡大しています。大きい素材を使うと鮮明になります`);
  const shadow = l.shadow === false ? null : { blur: 50, y: 24, x: 0, opacity: 0.3, color: '#000000', ...(l.shadow === undefined ? (phone ? {} : { opacity: 0 }) : l.shadow === true ? {} : l.shadow) };
  const pad = shadow?.opacity ? (shadow.blur * 1.6 + Math.max(Math.abs(shadow.x), Math.abs(shadow.y))) * px : 0;
  const size = [Math.ceil((w + pad * 2) * K), Math.ceil((h + pad * 2) * K)], radius = phone ? screen * 0.15 : (l.radius ?? 0) * px;
  const inside = { x: (pad + edge) * K, y: (pad + edge) * K, w: screen * K, h: (h - edge * 2) * K }, whole = { x: pad * K, y: pad * K, w: w * K, h: h * K };
  const base = createCanvas(...size), b = base.getContext('2d'), out = createCanvas(...size), o = out.getContext('2d');
  o.imageSmoothingQuality = 'high';
  const content = (c, src) => { c.save(); if (radius) { round(c, inside, phone ? radius * K - edge * K : radius * K); c.clip(); } c.imageSmoothingQuality = 'high'; c.drawImage(src, inside.x, inside.y, inside.w, inside.h); c.restore(); };
  if (shadow?.opacity) {
    const cast = createCanvas(...size), c = cast.getContext('2d');
    if (phone || l.video) { round(c, whole, radius * K); c.fill(); } else content(c, img);
    b.save(); b.shadowColor = rgba(shadow.color, shadow.opacity); b.shadowBlur = shadow.blur * px * K; b.shadowOffsetX = shadow.x * px * K; b.shadowOffsetY = shadow.y * px * K; b.drawImage(cast, 0, 0); b.restore();
    if (!phone) { b.globalCompositeOperation = 'destination-out'; b.drawImage(cast, 0, 0); b.globalCompositeOperation = 'source-over'; } // 透けた素材の下に、影のもとの形を残さない
  }
  if (phone) { round(b, whole, radius * K); b.fillStyle = '#16181d'; b.fill(); b.strokeStyle = '#4a4e57'; b.lineWidth = Math.max(1, 2.5 * px * K); round(b, { x: whole.x + b.lineWidth / 2, y: whole.y + b.lineWidth / 2, w: whole.w - b.lineWidth, h: whole.h - b.lineWidth }, radius * K); b.stroke(); }
  const show = (src) => { o.clearRect(0, 0, ...size); o.drawImage(base, 0, 0); content(o, src); };
  const element = { name: l.name, kind: 'layer', canvas: out, box, dest: [box.x - pad, box.y - pad, w + pad * 2, h + pad * 2], order: l.order ?? 'middle', tilt: l.rotate ?? 0, alpha: l.opacity ?? 1 };
  if (l.video) {
    clip = new Clip(l.video, img, { fps, start: l.start ?? 0, speed: l.speed ?? 1, loop: !!l.loop, width: inside.w, height: inside.h, filters });
    element.clip = clip;
    element.update = async (n) => show(await clip.at(n));
  } else show(img);
  return element;
}

/** 範囲 r を、変形 M(外側から順)で動かしたときの範囲 */
const moved = (r, M) => M.reduceRight((o, q) => {
  const p = [[o.x, o.y], [o.x + o.w, o.y], [o.x, o.y + o.h], [o.x + o.w, o.y + o.h]].map(([x, y]) => [q[0] * x + q[2] * y + q[4], q[1] * x + q[3] * y + q[5]]), xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
  return { ...o, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}, r);

/** 層を時刻 n(コマ)の状態で重ねる */
function paintElement(ctx, e, t, view, frames) {
  const dest = e.dest ?? [e.box.x, e.box.y, e.box.w, e.box.h];
  ctx.save();
  if (e.clipTo) { round(ctx, e.clipTo, e.clipTo.r); ctx.clip(); }
  paintWith(ctx, outer(e.spec, frames, t), e.box, view, e.spec.origin, () => {
    if (e.tilt) { const x = e.box.x + e.box.w / 2, y = e.box.y + e.box.h / 2; ctx.translate(x, y); ctx.rotate((e.tilt * Math.PI) / 180); ctx.translate(-x, -y); }
    if (e.alpha !== undefined) ctx.globalAlpha *= e.alpha;
    ctx.imageSmoothingQuality = 'high';
    if (e.pieces) for (const [i, p] of e.pieces.entries()) paintWith(ctx, inner(e.spec, frames, t, p.index), p.box, view, e.spec.origin, () => ctx.drawImage(p.canvas, p.box.x, p.box.y));
    else paintWith(ctx, inner(e.spec, frames, t), e.box, view, e.spec.origin, () => ctx.drawImage(e.canvas, ...dest));
  });
  ctx.restore();
}

export class Scene {
  /** s: {job, style, clip設定, layers, animate, motion, duration, background}、env: {fmt, fps, dir, filters} */
  constructor(s, env) { Object.assign(this, s); this.env = env; this.warnings = []; [this.W, this.H] = env.fmt.size; this.view = { w: this.W, h: this.H, px: Math.min(this.W, this.H) / 1080 }; }
  warn(code, message) { this.warnings.push({ code, message: `シーン${this.number}: ${message}` }); }

  async build() {
    const { W, H } = this, { fmt, fps, dir, filters } = this.env;
    const job = { ...this.job };
    let samples = null;
    if (this.background) { const c = createCanvas(W, H); paintBackground(c.getContext('2d'), this.background, W, H); job.image = temp(c, dir); this.style = { ...this.style, photo: {} }; } // 指定した色のまま使う
    if (this.video) {
      job.wholeSubject = true; // 被写体は動くので、形ではなく subject の枠全体を避ける
      const info = await probe(this.video.path), z = job.zoom ?? 1;
      this.clip = new Clip(this.video.path, info, { fps, start: this.video.start, speed: this.video.speed, loop: this.video.loop, width: W * z, height: H * z, filters });
      const last = Math.min(this.clip.length, Math.round(this.duration * fps)) - 1;
      samples = [0.5, 0.15, 0.85].map((p) => Math.round(last * p));
      if (!this.video.loop && this.clip.length < this.duration * fps - 1.5) this.warn('clip_short', `動画がシーンより短いため、最後のコマで止まります(動画 ${(this.clip.length / fps).toFixed(1)}秒、シーン ${this.duration.toFixed(1)}秒)。duration を短くするか、"loop": true を付けてください`);
    }
    const over = await Promise.all((this.layers ?? []).map((l, i) => makeLayer(l, i, 1, { W, H, fps, filters, warn: () => {} })));
    const compose = async (image) => {
      const list = [];
      const r = await render({ ...job, image }, this.style, fmt, null, (e) => { if (e.kind === 'restart') list.length = 0; else list.push(e); });
      return { r, list };
    };
    let best = null;
    // 動画では、文字がいちばん読みやすくなるコマに合わせて、文字色と影の濃さを決める
    for (const n of samples ?? [null]) {
      const image = n === null ? job.image : temp(await this.clip.at(n), dir);
      const made = await compose(image);
      this.elements = await this.assemble(made.list, over);
      if (samples) made.score = Math.min(9, ...[...(await this.legibility(samples)).values()].map((q) => q.contrast / q.need));
      if (!best || made.score > best.score) best = { ...made, elements: this.elements };
      if (!samples || made.score >= 1) break;
    }
    this.elements = best.elements;
    for (const e of this.elements) checkSpec(e.name, e.spec, this.motion.frames, this.duration, fps);
    this.layout = best.r.layout; this.colors = best.r.colors;
    // 明暗差は、動きも含めて review() で確かめる
    for (const w of best.r.warnings) if (w.code !== 'low_contrast' && !(this.background && /photo_lowres|subject/.test(w.code))) this.warn(w.code, w.message.replace(/^[\w]+: /, ''));
    this.unwatched = best.r.unwatched && !this.background;
    for (const e of over) e.clip?.close();
    await this.detail();
    await new Promise((r) => setImmediate(r)); // 使い終わった絵のメモリは、ここで処理が一度途切れたときに返る
    return this;
  }

  /** 層に動きの指定を結びつけ、重ねる順に並べる */
  async assemble(list, over) {
    const { W, H } = this, full = { x: 0, y: 0, w: W, h: H }, out = [];
    for (const e of list) {
      const photo = e.kind === 'photo' || e.kind === 'backdrop' || (e.kind === 'cover' && e.rect);
      const rect = photo && { x: e.rect[0] * W, y: e.rect[1] * H, w: e.rect[2] * W, h: e.rect[3] * H };
      const name = photo && this.video ? 'video' : e.name;
      if (e.kind === 'paper') { out.push({ name: 'paper', kind: 'paper', canvas: e.canvas, box: full, dest: [0, 0, W, H], spec: null }); continue; }
      const t = photo ? { canvas: e.canvas, box: rect } : trim(e.canvas);
      if (!t) continue;
      const q = { name, kind: e.kind, canvas: t.canvas, box: t.box, marks: e.marks, keys: e.keys, source: e };
      if (photo) { q.dest = [0, 0, W, H]; q.clipTo = { ...rect, r: e.radius }; if (this.video && e.kind === 'photo') q.update = async (n) => { const c = q.canvas.getContext('2d'); c.clearRect(0, 0, W, H); e.paint(q.canvas, await this.clip.at(n)); }; }
      out.push(q);
    }
    const under = (kinds) => { const i = out.findIndex((e) => !kinds.includes(e.kind)); return i < 0 ? out.length : i; };
    const ground = ['paper', 'photo', 'backdrop', 'subject'];
    const text = out.findIndex((e) => e.kind === 'text' || e.kind === 'box');
    out.splice(text < 0 ? out.length : text, 0, ...over.filter((e) => e.order === 'middle'));
    out.splice(under(ground), 0, ...over.filter((e) => e.order === 'back'));
    out.push(...over.filter((e) => e.order === 'front'));
    for (const e of out) e.spec = readSpec({ name: e.name, kind: e.kind, own: e.kind === 'layer' ? this.layers.find((l) => l.name === e.name).animate : undefined }, e.kind === 'paper' ? {} : this.animate, e.kind === 'paper' ? { ...this.motion, animate: {} } : this.motion, this.duration);
    this.link(out);
    return out;
  }

  /** 動きの指定がない文字の面(box)は、載せる文字と一緒に出す。空の面だけが先に見えるのを防ぐ */
  link(list) {
    for (const e of list) if (e.kind === 'box' && !e.spec.given) {
      const texts = list.filter((t) => t.kind === 'text' && e.keys.includes(t.name)), [one] = texts;
      if (texts.length === 1 && !one.spec.split) { // ボタンなど。面と文字を1つの物として、同じ範囲を基準に動かす
        e.spec = one.spec; one.dest = [one.box.x, one.box.y, one.box.w, one.box.h]; one.box = e.box;
      } else if (texts.length && texts.every((t) => t.spec.anims.length) && this.motion.frames.has('fade-in')) { // いくつかの文字を載せる面は、最初の文字と同時に出す
        const own = { animation: `fade-in 300ms ease-out ${Math.min(...texts.map((t) => t.spec.anims[0].delay))}s` };
        e.spec = readSpec({ name: e.name, kind: e.kind, own }, {}, this.motion, this.duration);
      }
    }
  }

  /** 配置が決まったあとで、拡大に備えた描き直しと、文字の分割をする */
  async detail() {
    const { W, H } = this, { fps, filters } = this.env;
    for (const [i, e] of this.elements.entries()) {
      const k = maxScale(e.spec, this.motion.frames);
      if (e.kind === 'layer') {
        const at = this.layers.findIndex((l) => l.name === e.name);
        this.elements[i] = { ...(await makeLayer(this.layers[at], at, k, { W, H, fps, filters, warn: (c, m) => this.warn(c, m) })), spec: e.spec };
      } else if (e.kind === 'photo' && !this.video && k > 1.01) {
        const K = Math.min(k, 1 / e.source.scale); // 元の写真より細かくは描かない
        if (K > 1.01) { const c = createCanvas(Math.round(W * K), Math.round(H * K)); e.source.paint(c); e.canvas = c; }
      }
      if (e.spec.split) {
        if (!e.source?.pieces) throw new Error(`animate.${e.name}: split は eyebrow / headline / sub / note / brand で使えます`);
        const [deco, ...rest] = e.source.pieces(e.spec.split, trim);
        e.pieces = [...(deco ? [{ ...deco, index: 0 }] : []), ...rest.map((p, n) => p && { ...p, index: n }).filter(Boolean)];
      }
      delete this.elements[i].source;
    }
  }

  async update(n) { for (const e of this.elements) await e.update?.(n); }
  /** n 番目のコマを描く */
  async draw(ctx, n) {
    await this.update(n);
    for (const e of this.elements) paintElement(ctx, e, n / this.env.fps, this.view, this.motion.frames);
  }

  /** 文字ごとの、いちばん悪い明暗差と、手前の層に隠れた割合を測る。moving なら、その時刻の動きも含める */
  async legibility(points, moving = false) {
    const { W, H, view } = this, frames = this.motion.frames, found = new Map();
    for (const n of points) {
      const t = n / this.env.fps, c = createCanvas(W, H), ctx = c.getContext('2d'), seen = [];
      await this.update(n);
      for (const e of this.elements) {
        const now = moving ? [outer(e.spec, frames, t), ...(e.pieces ?? [{ index: 0 }]).map((p) => inner(e.spec, frames, t, p.index))] : [{}];
        if (e.marks && now.every((s) => readable(s, view))) {
          const M = moving ? now.slice(0, e.pieces ? 1 : 2).map((s) => matrix(s, e.box, view, e.spec.origin)) : [];
          const look = analyse(c, W, H);
          for (const m0 of e.marks) {
            const m = moved(m0, M);
            seen.push(m);
            if (!m.color || m.outlined) continue;
            const text = lum(parse(m.color)), rect = [m.x / W, m.y / H, m.w / W, m.h / H], bg = m.bg ? [lum(parse(m.bg))] : [look.lum(rect)[0], look.lum(rect)[2]];
            const contrast = Math.min(...bg.map((b) => ratio(text, b))), need = m.size >= 34 * (Math.sqrt(W * H) / 1000) ? 3 : 4.5, old = found.get(m.key);
            if (!old || contrast / need < old.contrast / old.need) found.set(m.key, { hidden: 0, ...old, contrast, need, at: t, mark: m });
          }
        } else if (e.kind === 'layer' && seen.length) {
          const one = createCanvas(W, H);
          if (moving) paintElement(one.getContext('2d'), e, t, view, frames); else one.getContext('2d').drawImage(e.canvas, ...e.dest);
          for (const m of seen) {
            const d = one.getContext('2d').getImageData(Math.max(0, m.x | 0), Math.max(0, m.y | 0), Math.max(1, m.w | 0), Math.max(1, m.h | 0)).data;
            let s = 0; for (let i = 3; i < d.length; i += 16) s += d[i];
            const part = (s * 16) / d.length / 255, old = found.get(m.key);
            if (old && part > old.hidden) Object.assign(old, { hidden: Math.min(1, part), by: e.name, when: t });
          }
        }
        if (moving) paintElement(ctx, e, t, view, frames); else if (!e.marks || e.kind !== 'text') ctx.drawImage(e.canvas, ...(e.dest ?? [e.box.x, e.box.y]));
      }
    }
    return found;
  }

  /** 重ねた画像や動画が、文字の前か後ろに0.2秒以上かかるコマ。範囲だけを比べるので、全部のコマを調べられる */
  crossings(n) {
    const { fps } = this.env, { view } = this, frames = this.motion.frames, mid = parseOrigin(), found = [];
    const layers = this.elements.filter((e) => e.kind === 'layer'), texts = this.elements.filter((e) => e.marks);
    if (!layers.length) return found;
    const hits = new Map();
    for (let i = 0; i < n; i++) {
      const t = i / fps, seen = layers.map((e) => {
        const now = [outer(e.spec, frames, t), inner(e.spec, frames, t)], tilt = e.tilt ? [matrix({ rotate: { fn: 'rotate', args: [[e.tilt]] } }, e.box, view, mid)] : [];
        return { box: moved(e.box, [matrix(now[0], e.box, view, e.spec.origin), ...tilt, matrix(now[1], e.box, view, e.spec.origin)]), alpha: now.reduce((a, s) => a * (s.opacity?.[0] ?? 1), e.alpha) };
      });
      for (const e of texts) {
        const now = [outer(e.spec, frames, t), ...(e.pieces ?? [{ index: 0 }]).map((p) => inner(e.spec, frames, t, p.index))];
        if (!now.every((s) => readable(s, view))) continue;
        const M = now.slice(0, e.pieces ? 1 : 2).map((s) => matrix(s, e.box, view, e.spec.origin));
        for (const m0 of e.marks) {
          const m = moved(m0, M);
          for (const [k, { box, alpha }] of seen.entries()) {
            const w = Math.min(m.x + m.w, box.x + box.w) - Math.max(m.x, box.x), h = Math.min(m.y + m.h, box.y + box.h) - Math.max(m.y, box.y), part = w > 0 && h > 0 ? (w * h * alpha) / (m.w * m.h) : 0;
            if (part > 0.12) { const key = `${m0.key} ${k}`; if (!hits.has(key)) hits.set(key, []); hits.get(key).push([i, part]); }
          }
        }
      }
    }
    // いちばん重なるコマと、重なっている間の中ほどのコマを、画素で確かめる
    for (const list of hits.values()) if (new Set(list.map((q) => q[0])).size >= fps * 0.2) found.push(list.reduce((a, b) => (b[1] > a[1] ? b : a))[0], list[list.length >> 1][0]);
    return found;
  }

  /** 書き出す前に、読めない文字や短すぎる表示を知らせる */
  async review() {
    const { fps } = this.env, n = Math.max(2, Math.round(this.duration * fps)), moving = this.clip || this.elements.some((e) => e.clip);
    const count = moving ? Math.min(40, Math.max(7, Math.ceil(this.duration * 2))) : 7; // 動画は背景が変わり続けるので、0.5秒ごとに見る
    const at = [...new Set([...Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) / count) * (n - 1))), ...this.crossings(n)])].sort((a, b) => a - b);
    const found = await this.legibility(at, true);
    for (const [key, q] of found) {
      if (q.contrast < q.need - 0.05) this.warn('low_contrast', `${key} の文字と背景の明暗差が、${q.at.toFixed(1)}秒のところで${q.contrast.toFixed(1)}:1です(目安${q.need}:1以上)${q.mark.bg ? nearest(q.mark, q.need) : ''}`);
      if (q.hidden > 0.12) this.warn('text_hidden', `${key} が、${q.when.toFixed(1)}秒のところで ${q.by} に約${Math.round(q.hidden * 100)}%隠れています`);
    }
    for (const e of this.elements) if (e.marks && e.kind === 'text' && this.job[e.name] && e.name !== 'logo') {
      let shown = 0;
      const [from, to] = [this.overlap ?? 0, this.duration - (this.tail ?? 0)]; // 場面が切り替わっている間は、読める時間に数えない
      const all = (e.pieces ?? [{ index: 0 }]);
      for (let i = 0; i < n; i += 2) { const t = i / fps; if (t >= from && t < to && [outer(e.spec, this.motion.frames, t), inner(e.spec, this.motion.frames, t, all.at(-1).index)].every((s) => readable(s, this.view))) shown += 2 / fps; }
      const src = this.job[e.name], text = typeof src === 'object' ? Object.values(src).join('') : String(src), need = 0.6 + text.replace(/[\s*]/g, '').length / 10;
      if (shown < need) this.warn('too_fast', `${e.name} をすべて読める時間が${shown.toFixed(1)}秒しかありません(目安${need.toFixed(1)}秒)。duration を延ばすか、動きを短くしてください`);
    }
  }
  close() { this.clip?.close(); for (const e of this.elements ?? []) e.clip?.close(); }
}
