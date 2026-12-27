// 効果音: 動きの指定から鳴らす時刻を決め、同梱の音か手持ちの音ファイルを並べて1本の音にする
import { writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { absFrom } from '../render.js';
import { ROOT, readJson } from '../style.js';
import { matrix, seconds } from './css.js';
import { decode } from './ffmpeg.js';
import { loadMarks } from './marks.js';
import { checkTargets, pickFor, run } from './motion.js';

const RATE = 48000, DIR = join(ROOT, 'sounds');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const sounds = () => Object.entries(readJson(join(DIR, 'index.json'))).filter(([k]) => k[0] !== '$').map(([name, s]) => ({ name, ...s, path: join(DIR, s.file) }));

/** 全体の指定に、場面の指定を重ねる。false は鳴らさない、true は動きに合わせておまかせ */
export function mergeSfx(common, own) {
  for (const v of [common, own]) if (v !== undefined && typeof v !== 'boolean' && !isObj(v)) throw new Error('sfx は true / false か {"headline": "pluck"} の形で指定してください');
  if (!(own ?? common)) return null;
  return own === false ? null : { ...(isObj(common) && common), ...(isObj(own) && own) };
}

const CUE = ['sound', 'at', 'volume', 'pitch'];
const ranged = (v, a, b, where) => { if (!(Number.isFinite(v) && v >= a && v <= b)) throw new Error(`${where} は ${a}〜${b} の数で指定してください: ${JSON.stringify(v)}`); return v; };
/** "drop" / "my.wav" / {sound, at, volume, pitch} / それらの配列 を、同じ形にそろえる */
function readCues(src, where, base, bank) {
  if (src === 'none' || src === null || src === false) return [];
  return [].concat(src).map((one) => {
    const c = typeof one === 'string' ? { sound: one } : one;
    if (!isObj(c) || typeof c.sound !== 'string') throw new Error(`${where} は "drop"、"音のファイル.wav"、{"sound": "drop", "at": "1.2s"} のどれかで指定してください`);
    for (const k of Object.keys(c)) if (!CUE.includes(k)) throw new Error(`${where} に "${k}" という項目はありません。使えるもの: ${CUE.join(', ')}`);
    const known = bank.find((s) => s.name === c.sound);
    if (!known && !extname(c.sound)) throw new Error(`${where}: 効果音 "${c.sound}" はありません。使えるもの: ${bank.map((s) => s.name).join(', ')}、または音のファイル`);
    const at = c.at === undefined || ['start', 'land'].includes(c.at) ? c.at : seconds(c.at, `${where}.at`);
    return { sound: known ?? { name: c.sound, path: absFrom(join(base, 'x'), c.sound), gain: 0 }, at, volume: ranged(c.volume ?? 1, 0, 4, `${where}.volume`), pitch: ranged(c.pitch ?? 0, -24, 24, `${where}.pitch`) };
  });
}

/** 出てくる動きの種類と、始まる時刻・着く時刻。画面の外からの移動は slide、縮んで出れば pop、大きく出て押されれば stamp */
export function readMove(anims, frames, box, view, origin) {
  const a = anims.find((q) => Number.isFinite(q.count) && q.duration > 0);
  if (!a) return null;
  const mid = [box.x + box.w / 2, box.y + box.h / 2], short = Math.min(view.w, view.h), n = 120;
  const at = (i) => {
    const s = run([a], frames, a.delay + (i / n) * a.duration), m = matrix(s, box, view, origin);
    return { far: Math.hypot(m[0] * mid[0] + m[2] * mid[1] + m[4] - mid[0], m[1] * mid[0] + m[3] * mid[1] + m[5] - mid[1]) / short, sx: Math.hypot(m[0], m[1]), sy: Math.hypot(m[2], m[3]), clip: !!s['clip-path'] };
  };
  const first = at(0), small = Math.max(first.sx, first.sy), large = Math.min(first.sx, first.sy);
  const kind = first.far >= 0.25 ? 'slide' : small <= 0.7 ? 'pop' : large >= 1.4 ? 'stamp' : first.clip ? 'wipe' : first.far > 0 ? 'shift' : 'fade';
  // 着いたと見えるのは、動きの終わりより前。残りがわずかになったときを探す
  const there = kind === 'stamp' ? (q) => q.sx <= 1.05 : (q) => q.far <= 0.04 && q.sx >= 0.95;
  let i = 0;
  if (kind === 'wipe') i = n; else while (i < n && !there(at(i))) i++;
  return { kind, start: a.delay, land: a.delay + (i / n) * a.duration };
}

const THING = ['layer', 'product', 'subject'];
/** おまかせのときの音。静かに現れるだけの動きには付けない */
function auto(e, move) {
  if (!move) return [];
  if (e.spec.split === 'chars') return [move.kind === 'fade' ? 'tick' : 'pluck'];
  if (move.kind === 'slide') return THING.includes(e.kind) ? ['rise', { sound: 'drop', at: 'land' }] : ['slide'];
  return { pop: ['pluck'], stamp: ['thud'] }[move.kind] ?? [];
}

const SCALE = [0, 2, 4, 7, 9, 12, 14, 16]; // 1字ずつ上げる音の高さ(半音)。どこで止まっても濁らない並び
/** sokyu record で撮った動画なら、触れた時刻と文字が出た時刻に鳴らす。sound を指定した操作は、結果が見え始めるまで少しだけ待つ */
function recorded(e, s) {
  const src = e.kind === 'layer' ? s.layers.find((l) => l.name === e.name) : e.kind === 'photo' ? s.video && { ...s.video, video: s.video.path } : null, marks = src?.video && loadMarks(src.video);
  if (!marks) return [];
  const at = (t) => (t - (src.start ?? 0)) / (src.speed ?? 1);
  return [...(marks.taps ?? []).map((t) => ({ sound: t.sound ?? 'click', at: at(t.at + (t.sound ? 0.067 : 0)) })), ...(marks.keys ?? []).map((t) => ({ sound: 'tick', at: at(t), volume: 0.7 }))].filter((c) => c.at >= 0 && c.at < s.duration);
}

/** 1場面で鳴らす音の一覧。時刻は動画全体での秒 */
export function sceneCues(s, view, base) {
  if (!s.sfx) return [];
  const { volume = 1, transition, ...given } = s.sfx, where = `シーン${s.number} の sfx`, bank = sounds(), out = [];
  ranged(volume, 0, 4, `${where}.volume`);
  checkTargets(given, s.names, 'sfx');
  for (const [k, v] of Object.entries(given)) readCues(v, `${where}.${k}`, base, bank); // この場面にない要素でも、書き誤りは知らせる
  const add = (cues, { target, move, pan, pieces = [0], stagger = 0, made }) => {
    for (const c of cues) {
      const timed = Number.isFinite(c.at), hit = move && ['slide', 'stamp'].includes(move.kind);
      if (timed && (c.at < 0 || c.at >= s.duration)) throw new Error(`${where}.${target}.at は、場面の長さ(${s.duration.toFixed(1)}秒)の中で指定してください`);
      const { start, land } = timed || !move ? { start: c.at || 0, land: c.at || 0 } : move;
      const fill = !!c.sound.move && c.at === undefined && land > start; // 動いている間に鳴らす
      const from = fill || c.at === 'start' ? start : c.at === 'land' || (hit && c.sound.file) ? land : start;
      let last = -1;
      for (const i of timed ? [0] : pieces) {
        const at = from + i * stagger;
        if (at >= s.duration || (last >= 0 && at - last < 0.04)) continue; // 詰まりすぎると1つの雑音に聞こえる
        last = at;
        const step = pieces.length > 1 && !timed && c.sound.name === 'pluck' ? SCALE[Math.round(pieces.length <= SCALE.length ? i : (i / pieces.at(-1)) * (SCALE.length - 1))] ?? SCALE.at(-1) : 0;
        out.push({ at: s.start + at, target, sound: c.sound, fill: fill ? land - start : 0, volume: c.volume * volume, pitch: c.pitch + step, pan, made });
      }
    }
  };
  if (s.transition) {
    const box = { x: 0, y: 0, w: view.w, h: view.h }, move = readMove(s.transition.enter, s.motion.frames, box, view, [[0, 0.5, 0, 0], [0, 0.5, 0, 0]]), own = transition !== undefined;
    add(readCues(own ? transition : ['slide', 'wipe'].includes(move?.kind) ? 'slide' : 'none', `${where}.transition`, base, bank), { target: 'transition', move, pan: 0, made: !own });
  } else if (transition !== undefined) readCues(transition, `${where}.transition`, base, bank);
  for (const e of s.scene.elements) if (e.spec) {
    const src = pickFor(e, given), made = src === undefined;
    if (made && e.kind === 'box' && s.scene.elements.some((t) => t.kind === 'text' && t.spec === e.spec)) continue; // ボタンの面は、文字と同じ動きなので1回だけ鳴らす
    const one = e.pieces?.[0]?.box ?? e.box, move = readMove(e.spec.anims, s.motion.frames, one, view, e.spec.origin);
    const x = e.box.x + e.box.w / 2, pan = Math.max(-0.5, Math.min(0.5, x / view.w - 0.5));
    add(readCues(made ? [...auto(e, move), ...recorded(e, s)] : src, `${where}.${e.name}`, base, bank), { target: e.name, move, pan, made, pieces: move && e.pieces ? [...new Set(e.pieces.map((p) => p.index))].sort((a, b) => a - b) : undefined, stagger: e.spec.stagger });
  }
  return out;
}

/** 別々の要素が同時に同じ音を鳴らすと、うるさいだけなので、おまかせの音は1つにする */
export function thin(cues) {
  const keep = [];
  for (const c of [...cues].sort((a, b) => a.at - b.at)) if (!c.made || !keep.some((k) => k.sound.name === c.sound.name && k.target !== c.target && c.at - k.at < 0.2)) keep.push(c);
  return keep;
}

const cache = new Map();
/** 音を読み、いちばん大きいところの大きさをそろえる。手持ちの音も、同梱の音と同じくらいの大きさで鳴る */
async function load(sound) {
  if (!cache.has(sound.path)) cache.set(sound.path, (async () => {
    const d = await decode(sound.path, { rate: RATE, seconds: 15 }), n = d.length / 2, w = Math.round(RATE * 0.05);
    let peak = 0, loud = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      const p = d[2 * i] ** 2 + d[2 * i + 1] ** 2;
      peak = Math.max(peak, Math.abs(d[2 * i]), Math.abs(d[2 * i + 1])); sum += p;
      if (i >= w) sum -= d[2 * (i - w)] ** 2 + d[2 * (i - w) + 1] ** 2;
      loud = Math.max(loud, sum);
    }
    if (!(peak > 1e-4)) throw new Error(`音が入っていません: ${sound.path}`);
    return { d, n, gain: Math.min(0.18 / Math.sqrt(loud / w / 2), 0.7 / peak) };
  })());
  return cache.get(sound.path);
}

/** 並べた音を1本のWAVにする */
export async function mixSfx(cues, total, path) {
  const size = Math.round(total * RATE), mix = new Float32Array(size * 2);
  for (const c of cues) {
    const { d, n, gain } = await load(c.sound), long = n / RATE;
    // 動きが音より短いときは、少しだけ速めて動きに近づける
    const rate = 2 ** (c.pitch / 12) * (c.fill ? Math.min(1.6, Math.max(1, long / c.fill)) : 1), play = long / rate;
    const from = Math.round((c.at + (c.fill ? Math.max(0, c.fill - play) : 0)) * RATE), len = Math.floor((n - 1) / rate);
    const g = gain * c.volume * 10 ** ((c.sound.gain ?? 0) / 20), L = g * Math.min(1, 1 - c.pan), R = g * Math.min(1, 1 + c.pan);
    for (let i = 0; i < len && from + i < size; i++) {
      const x = i * rate, k = Math.floor(x), f = x - k, edge = Math.min(1, (size - from - i) / 1440); // 動画の終わりで、ぷつっと切らない
      mix[2 * (from + i)] += (d[2 * k] * (1 - f) + d[2 * k + 2] * f) * L * edge;
      mix[2 * (from + i) + 1] += (d[2 * k + 1] * (1 - f) + d[2 * k + 3] * f) * R * edge;
    }
  }
  const h = Buffer.alloc(44), bytes = mix.byteLength;
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  writeFileSync(path, Buffer.concat([h, Buffer.from(mix.buffer)]));
  return { path, at: 0, length: total };
}

/** 結果に出す一覧。1字ずつの音は1行にまとめる */
export function listCues(cues) {
  const m = new Map();
  for (const c of cues) { const key = `${c.target} ${c.sound.name}`, q = m.get(key); if (q) q.times++; else m.set(key, { at: +c.at.toFixed(2), target: c.target, sound: c.sound.name, times: 1 }); }
  return [...m.values()].map(({ times, ...q }) => (times > 1 ? { ...q, times } : q));
}
