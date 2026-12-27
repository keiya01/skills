// ffmpeg の呼び出し: 動画の情報を読む・コマを取り出す・コマを動画にまとめる
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, extname, join, basename } from 'node:path';
import { createCanvas, ImageData } from '@napi-rs/canvas';

const run = promisify(execFile);
// Homebrew の ffmpeg-full は PATH に入らない。HDRを直す部品(zscale)があるので、入っていれば優先する
const FULL = ['/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg', '/usr/local/opt/ffmpeg-full/bin/ffmpeg'].find((p) => existsSync(p));
const FFMPEG = process.env.SOKYU_FFMPEG || FULL || 'ffmpeg';
export const FFPROBE = process.env.SOKYU_FFPROBE || (FFMPEG === 'ffmpeg' ? 'ffprobe' : join(dirname(FFMPEG), 'ffprobe'));
const missing = (e) => (e.code === 'ENOENT' ? new Error('ffmpeg が見つかりません。Macでは brew install ffmpeg で入ります。別の場所にあるときは SOKYU_FFMPEG に指定してください') : null);
const file = (p) => `file:${p}`; // 名前が - や http で始まっても、必ずファイルとして開く

export async function ready() {
  try { return (await run(FFMPEG, ['-hide_banner', '-filters'], { maxBuffer: 1e8 })).stdout; } catch (e) { throw missing(e) ?? e; }
}

const known = new Map();
export function probe(path) {
  if (!known.has(path)) known.set(path, read(path));
  return known.get(path);
}
async function read(path) {
  if (!existsSync(path)) throw new Error(`ファイルが見つかりません: ${path}`);
  let o;
  try { o = JSON.parse((await run(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file(path)], { maxBuffer: 1e8 })).stdout); } catch (e) { throw missing(e) ?? new Error(`動画や音声として読み込めません: ${path}`); }
  const v = o.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic), a = o.streams.find((s) => s.codec_type === 'audio');
  const turn = Math.abs(Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  const [n, d] = String(v?.sample_aspect_ratio ?? '1:1').split(':').map(Number), sar = n > 0 && d > 0 ? n / d : 1;
  const w = v && Math.round(v.width * sar), h = v?.height;
  return {
    video: !!v, audio: !!a, width: turn ? h : w, height: turn ? w : h, duration: Number(v?.duration ?? o.format.duration ?? 0) || Number(o.format.duration) || 0,
    hdr: ['arib-std-b67', 'smpte2084'].includes(v?.color_transfer), matrix: v?.color_space && v.color_space !== 'unknown' ? null : h >= 720 ? 'bt709' : 'smpte170m',
  };
}

/** 音を、左右交互の小数の並びにして読む */
export async function decode(path, { rate, seconds }) {
  if (!(await probe(path)).audio) throw new Error(`音声がありません: ${path}`);
  const { stdout } = await run(FFMPEG, ['-v', 'error', '-i', file(path), '-map', '0:a:0', '-t', String(seconds), '-ac', '2', '-ar', String(rate), '-f', 'f32le', 'pipe:1'], { encoding: 'buffer', maxBuffer: 1e8 });
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length >> 3) * 8));
}

/** コマの間隔が不ぞろいな録画を、1秒 fps コマにそろえる。あとで切り出しやすいように、細かめに残す */
export async function steady(path, out, fps) {
  try { await run(FFMPEG, ['-v', 'error', '-y', '-i', file(path), '-an', '-vf', `fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-g', String(fps), out], { maxBuffer: 1e8 }); } catch (e) { throw missing(e) ?? new Error(`録画を読み込めません: ${(e.stderr ?? e.message).trim().split('\n').at(-1)}`); }
}

/** 動画のコマを順に取り出す。at(i) は、fps で数えて i 番目のコマ。終わりを過ぎたら最後のコマを返す */
export class Clip {
  constructor(path, info, { fps, start = 0, speed = 1, width, height, loop = false, filters }) {
    Object.assign(this, { path, info, fps, start, speed, loop });
    // 使う大きさより大きいときだけ、先に縮めて軽くする
    const k = Math.min(1, Math.max(width / info.width, height / info.height));
    this.width = Math.max(2, Math.round(info.width * k)); this.height = Math.max(2, Math.round(info.height * k));
    this.length = Math.max(1, Math.floor(((info.duration - start) / speed) * fps + 1e-6));
    if (info.hdr && !/ zscale /.test(filters)) throw new Error(`HDRの動画をふつうの色に直せません(この ffmpeg には zscale がありません)。Macでは brew install ffmpeg-full で使えるようになります。入れられないときは、SDRで書き出した動画を使ってください: ${path}`);
    this.canvas = createCanvas(this.width, this.height); this.ctx = this.canvas.getContext('2d');
    this.index = -1; this.proc = null; this.ended = false;
  }
  open(i) {
    this.close();
    const { info } = this, color = info.hdr ? 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.7:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,' : '';
    const size = `scale=${this.width}:${this.height}:flags=lanczos${info.matrix && !info.hdr ? `:in_color_matrix=${info.matrix}` : ''}`;
    this.proc = spawn(FFMPEG, ['-v', 'error', '-ss', String(this.start + (i / this.fps) * this.speed), '-i', file(this.path), '-an', '-sn', '-vf', `${color}setpts=(PTS-STARTPTS)/${this.speed},fps=${this.fps},${size},format=rgba`, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc.on('error', () => {});
    this.error = ''; this.proc.stderr.on('data', (d) => { this.error = (this.error + d).slice(-2000); });
    this.bytes = this.proc.stdout[Symbol.asyncIterator](); this.left = null;
    this.index = i - 1; this.ended = false;
  }
  async next() {
    const size = this.width * this.height * 4, out = Buffer.allocUnsafe(size);
    let n = 0;
    while (n < size) {
      if (!this.left?.length) { const { value, done } = await this.bytes.next(); if (done) return null; this.left = value; }
      const k = Math.min(size - n, this.left.length);
      this.left.copy(out, n, 0, k); this.left = this.left.subarray(k); n += k;
    }
    return out;
  }
  async at(i) {
    i = this.loop ? i % this.length : Math.min(i, this.length - 1);
    if (i === this.index || (this.ended && i > this.index)) return this.canvas;
    if (!this.proc || i < this.index || i > this.index + this.fps * 2) this.open(i);
    let last = null;
    while (this.index < i) {
      const d = await this.next();
      if (!d) { if (this.index < 0 || (!last && !this.drawn)) throw new Error(`動画のコマを取り出せません: ${this.path}: ${this.error}`); this.ended = true; break; }
      last = d; this.index++;
    }
    if (last) { this.ctx.putImageData(new ImageData(new Uint8ClampedArray(last.buffer, last.byteOffset, last.length), this.width, this.height), 0, 0); this.drawn = true; }
    return this.canvas;
  }
  close() { this.proc?.kill('SIGKILL'); this.proc = null; }
}

/** 音の重ね方を ffmpeg のフィルタにする。sounds: {path, at, from, length, speed, volume, fadeIn, fadeOut, loop} */
function mixAudio(sounds, total) {
  const inputs = [], chains = [];
  sounds.forEach((s, i) => {
    if (s.loop) inputs.push('-stream_loop', '-1');
    inputs.push('-i', file(s.path));
    const tempo = []; let r = s.speed ?? 1;
    while (r > 2) { tempo.push('atempo=2'); r /= 2; }
    while (r < 0.5) { tempo.push('atempo=0.5'); r /= 0.5; }
    if (r !== 1) tempo.push(`atempo=${r}`);
    const f = [`atrim=start=${s.from ?? 0}`, 'asetpts=PTS-STARTPTS', ...tempo, `atrim=duration=${s.length}`, 'aresample=48000', 'aformat=channel_layouts=stereo', `volume=${s.volume ?? 1}`];
    if (s.fadeIn) f.push(`afade=t=in:d=${s.fadeIn}`);
    if (s.fadeOut) f.push(`afade=t=out:st=${Math.max(0, s.length - s.fadeOut)}:d=${s.fadeOut}`);
    f.push(`adelay=${Math.round(s.at * 1000)}:all=1`);
    chains.push(`[${i + 1}:a:0]${f.join(',')}[a${i}]`);
  });
  chains.push(`${sounds.map((_, i) => `[a${i}]`).join('')}amix=inputs=${sounds.length}:normalize=0:duration=longest,alimiter=limit=0.95:level=0,apad,atrim=duration=${total}[out]`);
  return [...inputs, '-filter_complex', chains.join(';'), '-map', '0:v', '-map', '[out]', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000'];
}

/** コマ(RGBAの画素)を受け取り、H.264 の MP4 / MOV にする */
export class Encoder {
  constructor(path, { width, height, fps, total, sounds = [], crf = 18 }) {
    this.path = path; mkdirSync(dirname(path), { recursive: true });
    this.temp = join(dirname(path), `.${basename(path, extname(path))}-${process.pid}${extname(path)}`); // 途中で止まっても、壊れた動画を残さない
    this.proc = spawn(FFMPEG, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0', ...(sounds.length ? mixAudio(sounds, total) : []),
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', this.temp], { stdio: ['pipe', 'ignore', 'pipe'] });
    this.error = ''; this.proc.stderr.on('data', (d) => { this.error = (this.error + d).slice(-3000); });
    this.proc.stdin.on('error', () => {});
    this.done = new Promise((ok, ng) => { this.proc.on('error', (e) => ng(missing(e) ?? e)); this.proc.on('close', (c) => (c ? ng(new Error(`動画を書き出せませんでした: ${this.error.trim()}`)) : ok())); });
    this.done.catch(() => {});
  }
  async add(pixels) {
    if (this.proc.exitCode !== null) await this.done;
    if (!this.proc.stdin.write(Buffer.from(pixels))) await Promise.race([new Promise((r) => this.proc.stdin.once('drain', r)), this.done]);
  }
  /** 最後のコマまでまとめる。save() を呼ぶまで、出力先には置かない */
  async end() { this.proc.stdin.end(); await this.done; }
  save() { renameSync(this.temp, this.path); }
  async finish() { await this.end(); this.save(); }
  abort() { this.proc.kill('SIGKILL'); rmSync(this.temp, { force: true }); }
}
