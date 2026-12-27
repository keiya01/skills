// 動画の指定(video.json)を読み、シーンをつないで書き出す
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { CONTENT_KEYS, checkPerFormat, jobFor, readJob } from '../check.js';
import { resolveFormat } from '../formats.js';
import { absFrom } from '../render.js';
import { loadStyle, merge, readJson } from '../style.js';
import { Encoder, probe, ready } from './ffmpeg.js';
import { paintWith, parseOrigin, seconds } from './css.js';
import { checkTargets, loadMotion, readTransition, run } from './motion.js';
import { listCues, mergeSfx, mixSfx, sceneCues, thin } from './sfx.js';
import { Scene, checkLayer, isVideo } from './scene.js';

const STILL = [...CONTENT_KEYS, 'subject', 'focus', 'zoom', 'flip', 'behind', 'photo', 'product', 'overrides'];
const BOTH = ['style', 'motion', 'transition', 'animate', 'layers', 'background', 'sound', 'volume', 'sfx', 'duration'];
const ONE = ['image', 'video', 'start', 'speed', 'loop'];
const TOP = ['scenes', 'format', 'fps', 'audio', 'keyframes', 'transitions', 'out', 'per_format', '$comment'];
const AUDIO = ['file', 'volume', 'start', 'fade_in', 'fade_out', 'loop'];
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function known(o, keys, where) {
  if (!isObj(o)) throw new Error(`${where || '動画の指定'} は { } の形で書いてください`);
  for (const k of Object.keys(o)) if (!keys.includes(k)) throw new Error(`"${where ? `${where}.` : ''}${k}" という項目はありません。使えるもの: ${keys.filter((q) => q !== '$comment').join(', ')}`);
}
const number = (v, a, b, name) => { if (!(Number.isFinite(v) && v >= a && v <= b)) throw new Error(`${name} は ${a}〜${b} の数で指定してください: ${JSON.stringify(v)}`); return v; };

/** 相対パスを、指定ファイルのある場所からのパスにする */
function anchor(o, here) {
  const q = { ...o };
  for (const k of ['image', 'video', 'logo']) if (typeof q[k] === 'string') q[k] = here(q[k]);
  if (Array.isArray(q.layers)) q.layers = q.layers.map((l) => (isObj(l) ? { ...anchor(l, here), ...(typeof l.cutout?.mask === 'string' && { cutout: { ...l.cutout, mask: here(l.cutout.mask) } }) } : l));
  if (typeof q.photo?.cutout?.mask === 'string') q.photo = { ...q.photo, cutout: { ...q.photo.cutout, mask: here(q.photo.cutout.mask) } };
  return q;
}

/** 書き方をそろえて、1サイズ分の計画にする */
async function plan(src, base, fmt) {
  const here = (p) => absFrom(join(base, 'x'), p);
  const whole = jobFor(src, fmt.name), fps = number(whole.fps ?? 30, 1, 60, 'fps');
  let scenes = whole.scenes ?? [Object.fromEntries(ONE.filter((k) => whole[k] !== undefined).map((k) => [k, whole[k]]))];
  if (!Array.isArray(scenes) || !scenes.length) throw new Error('scenes は、場面を1つ以上並べた配列にしてください');
  const common = anchor(Object.fromEntries(Object.entries(whole).filter(([k]) => [...STILL, ...BOTH].includes(k))), here);
  scenes = scenes.map((one, i) => {
    const s = typeof one === 'string' ? (isVideo(one) ? { video: one } : { image: one }) : one, at = `scenes[${i}]`;
    known(s, [...STILL, ...BOTH, ...ONE, 'per_format', '$comment'], at);
    checkPerFormat(s.per_format, resolveFormat);
    const mine = anchor(jobFor(s, fmt.name), here);
    // シーンに書いたものは全体の指定に重なる。animate は要素ごと、それ以外は丸ごと置き換える
    const own = { ...common, ...(mine.image || mine.video ? { background: undefined } : {}), ...mine, animate: merge(common.animate ?? {}, mine.animate ?? {}), sfx: mergeSfx(common.sfx, mine.sfx) };
    for (const [k, v] of Object.entries(mine.animate ?? {})) if (v === null) own.animate[k] = 'none';
    return { own, at };
  });
  const out = [];
  for (const [i, { own, at }] of scenes.entries()) {
    const layers = own.layers ?? [];
    if (!Array.isArray(layers)) throw new Error(`${at}.layers は配列で指定してください`);
    layers.forEach(checkLayer);
    const named = layers.map((l, k) => ({ ...l, name: l.name ?? `layer-${k + 1}`, ...(l.start !== undefined && { start: seconds(l.start, 'layers の start') }), ...(l.speed !== undefined && { speed: number(l.speed, 0.1, 10, 'layers の speed') }) }));
    const names = named.map((l) => l.name);
    if (new Set(names).size !== names.length) throw new Error(`${at}.layers に同じ name が2つあります`);
    if (names.some((n) => STILL.includes(n))) throw new Error(`${at}.layers の name に、${names.find((n) => STILL.includes(n))} は使えません`);
    const everyName = [...names, ...[...(src.layers ?? []), ...scenes.flatMap((q) => q.own.layers ?? [])].map((l) => l.name).filter(Boolean)];
    checkTargets(own.animate, everyName);
    if ([own.image, own.video, own.background].filter(Boolean).length !== 1) throw new Error(`${at} には image / video / background のどれか1つを指定してください`);
    const motion = loadMotion(own.motion ?? loadStyle(own.style ?? 'kippari', base).motion, base, { keyframes: whole.keyframes, transitions: whole.transitions });
    let video = null, duration = own.duration === undefined ? null : seconds(own.duration, `${at}.duration`);
    if (own.video) {
      const info = await probe(own.video), start = seconds(own.start ?? 0, `${at}.start`), speed = number(own.speed ?? 1, 0.1, 10, `${at}.speed`);
      if (!info.video) throw new Error(`映像がありません: ${own.video}`);
      if (start < 0 || start >= info.duration) throw new Error(`${at}.start が動画の長さ(${info.duration.toFixed(1)}秒)を超えています`);
      const p = own.photo ?? {};
      for (const [k, v] of [['behind', own.behind], ['photo.auto', p.auto], ['photo.cutout', p.cutout], ['photo.background', p.background]]) if (v) throw new Error(`${at}: ${k} は動画の下地には使えません`);
      video = { path: own.video, start, speed, loop: !!own.loop, audio: info.audio };
      duration ??= Math.min(60, (info.duration - start) / speed);
    } else for (const k of ['start', 'speed', 'loop']) if (own[k] !== undefined) throw new Error(`${at}.${k} は video と一緒に指定してください`);
    if (duration === null) { // 重ねる動画があるときは、その長さに合わせる
      const len = await Promise.all(named.filter((l) => l.video && !l.loop).map(async (l) => ((await probe(l.video)).duration - (l.start ?? 0)) / (l.speed ?? 1)));
      duration = len.length ? Math.min(60, Math.max(...len)) : 3;
    }
    number(duration, 0.2, 600, `${at} の長さ(秒)`);
    duration = Math.round(duration * fps) / fps;
    const content = Object.fromEntries(STILL.filter((k) => own[k] !== undefined).map((k) => [k, own[k]]));
    const job = readJob({ ...content, image: own.image ?? 'video' });
    out.push({ number: i + 1, job, style: loadStyle(own.style ?? 'kippari', base), motion, animate: own.animate, layers: named, background: own.background, video, duration, transition: i ? readTransition(own.transition ?? motion.transition, motion) : null, sound: own.sound, volume: own.volume ?? 1, sfx: own.sfx, names: everyName });
  }
  let at = 0;
  for (const [i, s] of out.entries()) {
    const d = s.transition ? Math.round(s.transition.duration * fps) / fps : 0;
    if (s.transition) {
      if (d >= s.duration || d + (out[i - 1].overlap ?? 0) > out[i - 1].duration) throw new Error(`シーン${s.number}: 切り替え(${d.toFixed(2)}秒)が、前後のシーンより長くなっています。duration を延ばすか、切り替えを短くしてください`);
      at -= d; s.overlap = d; out[i - 1].tail = d;
      try { for (let n = 0; n < Math.round(d * fps); n++) { run(s.transition.enter, s.motion.frames, n / fps); run(s.transition.leave, out[i - 1].motion.frames, n / fps); } } catch (e) { throw new Error(`シーン${s.number} の transition: ${e.message}`); }
    }
    s.start = Math.max(0, at); at = s.start + s.duration;
  }
  if (at > 600) throw new Error('動画は10分までにしてください');
  return { fmt, fps, scenes: out, total: Math.round(at * fps) / fps, audio: whole.audio };
}

async function soundsOf({ scenes, total, audio }, base) {
  const list = [];
  for (const [i, s] of scenes.entries()) {
    const soft = { fadeIn: Math.max(0.02, s.overlap ?? 0), fadeOut: Math.max(0.02, scenes[i + 1]?.overlap ?? 0) };
    const add = async (path, { start = 0, speed = 1, loop, volume = 1 }) => {
      const info = await probe(path);
      if (info.audio) list.push({ path, at: s.start, from: start, speed, loop, volume, length: loop ? s.duration : Math.max(0.05, Math.min(s.duration, (info.duration - start) / speed)), ...soft });
    };
    if (s.video?.audio && s.sound !== false) await add(s.video.path, { ...s.video, volume: s.volume });
    for (const l of s.layers) if (l.video && l.sound) await add(l.video, l);
  }
  if (audio) {
    const a = typeof audio === 'string' ? { file: audio } : audio;
    known(a, AUDIO, 'audio');
    if (typeof a.file !== 'string') throw new Error('audio.file に音声ファイルを指定してください');
    const path = absFrom(join(base, 'x'), a.file), info = await probe(path);
    if (!info.audio) throw new Error(`音声がありません: ${path}`);
    const from = seconds(a.start ?? 0, 'audio.start'), loop = a.loop !== false;
    list.push({ path, at: 0, from, volume: number(a.volume ?? 1, 0, 4, 'audio.volume'), loop, length: loop ? total : Math.min(total, info.duration - from), fadeIn: seconds(a.fade_in ?? 0, 'audio.fade_in'), fadeOut: seconds(a.fade_out ?? Math.min(1, total / 4), 'audio.fade_out') });
  }
  return list;
}

/** 全体の n コマ目を描く。切り替えの間は、前後のシーンを別々に描いて重ねる */
async function drawFrame(ctx, p, n, spare) {
  const [W, H] = p.fmt.size, t = n / p.fps, view = { w: W, h: H, px: Math.min(W, H) / 1080 }, full = { x: 0, y: 0, w: W, h: H }, origin = parseOrigin();
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H);
  const live = p.scenes.filter((s) => t >= s.start - 1e-6 && t < s.start + s.duration - 1e-6);
  if (!live.length) live.push(p.scenes.at(-1));
  for (const [i, s] of live.entries()) {
    const local = Math.min(n - Math.round(s.start * p.fps), Math.round(s.duration * p.fps) - 1), next = live[i + 1];
    if (!next && !i) { await s.scene.draw(ctx, local); break; }
    const x = spare.getContext('2d');
    x.clearRect(0, 0, W, H);
    await s.scene.draw(x, local);
    const move = next ? run(next.transition.leave, s.motion.frames, t - next.start) : run(s.transition.enter, s.motion.frames, t - s.start);
    paintWith(ctx, move, full, view, origin, () => ctx.drawImage(spare, 0, 0));
  }
}

/** 動画を開かなくても流れが分かるように、コマを並べた1枚を作る */
class Sheet {
  constructor(p, count = 12) {
    const n = Math.round(p.total * p.fps), [W, H] = p.fmt.size;
    this.at = [...new Set(Array.from({ length: Math.min(count, n) }, (_, i) => Math.round(((i + 0.5) / Math.min(count, n)) * n - 0.5)))];
    this.fps = p.fps; this.cols = W > H ? 3 : 6; this.w = W > H ? 480 : 300; this.h = Math.round((this.w * H) / W);
    this.canvas = createCanvas(this.cols * this.w, Math.ceil(this.at.length / this.cols) * this.h); this.x = this.canvas.getContext('2d');
    this.x.fillStyle = '#ffffff'; this.x.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }
  add(n, frame) {
    const i = this.at.indexOf(n); if (i < 0) return;
    const X = (i % this.cols) * this.w, Y = Math.floor(i / this.cols) * this.h, { x } = this, label = `${(n / this.fps).toFixed(1)}s`;
    x.imageSmoothingQuality = 'high'; x.drawImage(frame, X + 3, Y + 3, this.w - 6, this.h - 6);
    x.font = '20px "ZenKakuGothicNew-Bold"'; const w = x.measureText(label).width + 16;
    x.fillStyle = 'rgba(0,0,0,0.65)'; x.fillRect(X + 3, Y + 3, w, 28); x.fillStyle = '#ffffff'; x.fillText(label, X + 11, Y + 24);
  }
  jpeg() { return this.canvas.toBuffer('image/jpeg', 88); }
}

const release = (p) => { for (const s of p.scenes) { s.scene?.close(); s.scene = null; } };

/** options: out(出力先)、format、at(静止画にする時刻の配列)、preview(動画にせず一覧だけ) */
export async function makeVideo(file, { out, format, at, preview, guard = () => {}, log = () => {} } = {}) {
  const src = readJson(file), base = dirname(resolve(file));
  known(src, [...STILL, ...BOTH, ...ONE, ...TOP], '');
  checkPerFormat(src.per_format, resolveFormat);
  const filters = await ready(), dir = mkdtempSync(join(tmpdir(), 'sokyu-video-'));
  const target = out ?? (src.out ? absFrom(join(base, 'x'), src.out) : 'out/'), ext = extname(target).toLowerCase();
  if (ext && !['.mp4', '.mov'].includes(ext)) throw new Error(`動画の書き出しは .mp4 か .mov です: ${target}`);
  const names = [].concat(format ?? src.format ?? 'reel').flatMap((f) => String(f).split(',')).map((s) => s.trim());
  const formats = [...new Set(names)].map(resolveFormat), stem = ext ? basename(target, extname(target)) : basename(file, extname(file)), folder = resolve(ext ? dirname(target) : target);
  const files = [], warnings = [], notes = [];
  // 一部のサイズだけが新しくなった状態を残さないよう、全サイズができてから出力先に置く
  const movies = [], images = [], plans = [];
  let size = null; // 作業中のサイズ。エラーで知らせる
  try {
    for (const f of formats) {
      size = f.name;
      if (f.size.some((v) => v % 2)) throw new Error(`動画の幅と高さは偶数にしてください: ${f.size.join('x')}`);
      plans.push(await plan(src, base, f));
    }
    size = null;
    const nameOf = (f, tail) => join(folder, `${stem}${ext && formats.length === 1 ? '' : `-${f.name}`}${tail}`);
    guard(formats.flatMap((f) => [nameOf(f, ext || '.mp4'), nameOf(f, '-sheet.jpg')]), plans.flatMap((p) => p.scenes.flatMap((s) => [s.video?.path, !s.video && !s.background && s.job.image, s.job.logo, ...s.layers.flatMap((l) => [l.image, l.video])])).filter(Boolean));
    const build = async (p, s) => { s.scene = new Scene(s, { fmt: p.fmt, fps: p.fps, dir, filters }); await s.scene.build(); };
    // 後のサイズの誤りで、書き出した時間が無駄にならないよう、先に全サイズを組んで点検する
    const again = plans.length > 1 && !preview && !at?.length; // 全サイズの層を持ち続けるとメモリを使いすぎるので、描く前に組み直す
    for (const p of plans) {
      size = p.fmt.name;
      p.sounds = await soundsOf(p, base); p.cues = [];
      for (const s of p.scenes) {
        await build(p, s);
        await s.scene.review();
        p.cues.push(...sceneCues(s, s.scene.view, base));
        warnings.push(...s.scene.warnings.map((w) => ({ code: w.code, message: `${p.fmt.name}: ${w.message}` })));
        if (s.scene.unwatched && s.scene.elements.some((e) => e.marks)) notes.push(`${p.fmt.name} シーン${s.number}`);
        s.scene.close();
      }
      p.cues = thin(p.cues);
      if (p.cues.length) p.sounds.push(await mixSfx(p.cues, p.total, join(dir, `sfx-${p.fmt.name}.wav`)));
      if (again) release(p);
    }
    for (const p of plans) {
      size = p.fmt.name;
      const [W, H] = p.fmt.size, frames = Math.round(p.total * p.fps), canvas = createCanvas(W, H), ctx = canvas.getContext('2d'), spare = createCanvas(W, H);
      if (again) for (const s of p.scenes) await build(p, s);
      const info = { format: p.fmt.name, size: `${W}x${H}`, seconds: +p.total.toFixed(2), fps: p.fps, sound: p.sounds.length > 0, ...(p.cues.length && { sfx: listCues(p.cues) }), scenes: p.scenes.map((s) => ({ start: +s.start.toFixed(2), seconds: +s.duration.toFixed(2), layout: s.scene.layout, targets: s.scene.elements.filter((e) => e.kind !== 'paper').map((e) => e.name) })) };
      if (at?.length) {
        info.stills = [];
        for (const t of at) {
          if (!(t >= 0 && t <= p.total)) throw new Error(`--at は 0〜${p.total.toFixed(1)} 秒で指定してください: ${t}`);
          await drawFrame(ctx, p, Math.min(frames - 1, Math.round(t * p.fps)), spare);
          const path = nameOf(p.fmt, `-${t.toFixed(2)}s.png`);
          images.push([path, canvas.toBuffer('image/png')]); info.stills.push(path);
        }
      } else {
        const sheet = new Sheet(p), path = nameOf(p.fmt, ext || '.mp4');
        if (preview) for (const n of sheet.at) { await drawFrame(ctx, p, n, spare); sheet.add(n, canvas); }
        else {
          const enc = new Encoder(path, { width: W, height: H, fps: p.fps, total: p.total, sounds: p.sounds });
          movies.push(enc);
          for (let n = 0; n < frames; n++) {
            await drawFrame(ctx, p, n, spare);
            await enc.add(canvas.data());
            sheet.add(n, canvas);
            if (n % (p.fps * 2) === 0) log(`${p.fmt.name}: ${n}/${frames} コマ`);
          }
          await enc.end();
          info.path = path;
        }
        info.sheet = nameOf(p.fmt, '-sheet.jpg'); images.push([info.sheet, sheet.jpeg()]);
      }
      files.push(info);
      release(p);
    }
    size = null;
    mkdirSync(folder, { recursive: true });
    while (movies.length) { movies[0].save(); movies.shift(); }
    for (const [path, image] of images) writeFileSync(path, image);
  } catch (e) {
    throw size && formats.length > 1 ? new Error(`${size}: ${e.message}`, { cause: e }) : e;
  } finally {
    plans.forEach(release);
    for (const m of movies) m.abort();
    rmSync(dir, { recursive: true, force: true });
  }
  return { ok: true, files, warnings: [...new Map(warnings.map((w) => [w.message, w])).values()], ...(notes.length ? { notes: [`subject がないため、文字が被写体に重なっていないかは確かめていません(${notes.join(', ')})`] } : {}) };
}
