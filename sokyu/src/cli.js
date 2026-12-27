import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync, existsSync, lstatSync, statSync, realpathSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, basename } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { FORMATS, resolveFormat } from './formats.js';
import { ROOT, USER_DIR, listStyles, loadStyle, readJson } from './style.js';
import { render, registerFonts, absFrom } from './render.js';
import { CONTENT_KEYS, readJob, jobFor, checkPerFormat, checkCutout } from './check.js';
import { loadPhoto, analyse } from './photo.js';
import { subjectCanvas, separate } from './adjust.js';
import { shades, shadeSheet } from './shades.js';
import { parse } from './color.js';

const HELP = `sokyu: 写真の上に見出し・価格・バッジ・ボタンを載せて書き出す

  sokyu render <job.json> [-f feed,story] [-s スタイル] [-o 出力先]
  sokyu render --image photo.jpg -s tokka --headline "焼きたて\\n*半額*" -o out/
  sokyu video <video.json> [-f reel,feed] [-o 出力先.mp4]   動画・写真・切り抜きを動かしてMP4にする
      --preview     動画にせず、コマを並べた一覧だけを作る(速い)
      --at 0.5,2.1  その秒のコマをPNGにする
  sokyu record <flow.json> [-o app.mp4]   アプリの操作を自動で撮影する(WebはChrome、iOSはXcodeとMaestroが必要)
  sokyu motions [名前]          動きのテーマと、使える keyframes・場面の切り替えの一覧
  sokyu sounds                  動きに合わせて鳴らせる効果音の一覧
  sokyu cutout <画像> --subject 0.1,0.2,0.6,0.7 -o cut.png   被写体を切り抜いて透明PNGにする
  sokyu inspect <画像>          写真の大きさ・色・文字を置きやすい場所を調べる
  sokyu colors '#F28C28' --on '#FFFFFF,#1F2925' [-o colors.png]   明るさ違いを並べ、相手の色に対して読みやすい、いちばん近い色を出す
  sokyu styles [名前]           スタイルの一覧、または中身を表示
  sokyu new-style <名前> [--from tokka] [--project]   スタイルを複製して自分用を作る
  sokyu formats                 書き出しサイズの一覧
  sokyu fonts                   使えるフォントの一覧
  sokyu install-skill           Codex / Antigravity のスキル置き場にリンクを作る

render の内容(--名前 で指定。job.json でも同じ名前):
  image headline eyebrow sub price was cta points(読点なしの , 区切り) badge note brand logo
  subject(文字で隠したくない範囲 x,y,幅,高さ) focus(被写体の位置 0.5,0.4) zoom(1〜) flip(true/false/auto) quality(JPEG 1〜100)
  写真の補正(明るさ・色温度・ぼかしなど)は job.json の photo に書く。項目は references/style.md
  改行は \\n、強調は *ここ*。出力先の拡張子は .png / .jpg / .webp

結果はJSONで標準出力に出ます。warnings があれば内容を直して書き出し直してください。`;

const out = (o) => console.log(JSON.stringify(o, null, 2));

/** 書き出し先が入力の画像と同じファイルなら止める。リンク経由や、大文字小文字だけの違いも同じとみなす */
function guard(outputs, inputs) {
  const same = (a, b) => {
    if (resolve(a) === resolve(b)) return true;
    const [s, t] = [a, b].map((p) => statSync(p, { throwIfNoEntry: false }));
    return !!s && !!t && s.dev === t.dev && s.ino === t.ino;
  };
  for (const o of outputs) for (const i of inputs) if (i && same(o, i)) throw new Error(`元の画像(${i})を上書きしてしまうため中止しました。出力先を変えてください`);
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const commands = { render: cmdRender, inspect: cmdInspect, cutout: cmdCutout, colors: cmdColors, video: cmdVideo, record: cmdRecord, motions: cmdMotions, sounds: cmdSounds, styles: cmdStyles, 'new-style': cmdNewStyle, 'install-skill': cmdInstall };
  if (Object.hasOwn(commands, cmd ?? '')) return commands[cmd](rest);
  if (cmd === 'formats') return out(Object.entries(FORMATS).map(([name, f]) => ({ name, size: f.size.join('x'), note: f.note, safe_margin: f.safe.some(Boolean) ? { top: f.safe[0], right: f.safe[1], bottom: f.safe[2], left: f.safe[3] } : 'なし' })));
  if (cmd === 'fonts') { return out({ bundled_and_user: registerFonts(), add_fonts_to: join(USER_DIR, 'fonts') }); }
  if (cmd === '--version' || cmd === '-v') return console.log(readJson(join(ROOT, 'package.json')).version);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') return console.log(HELP);
  throw new Error(`コマンド "${cmd}" はありません。sokyu help で使い方を表示します`);
}

const str = { type: 'string' };
async function cmdRender(args) {
  const { values: v, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { ...Object.fromEntries([...CONTENT_KEYS, 'image', 'was', 'focus', 'subject', 'zoom', 'flip', 'quality'].map((k) => [k, str])), style: { ...str, short: 's' }, format: { ...str, short: 'f' }, out: { ...str, short: 'o' } },
  });
  const file = positionals[0];
  let job = file ? readJson(file) : {};
  if (!job || typeof job !== 'object' || Array.isArray(job)) throw new Error('job.json は { } の形で書いてください');
  const here = (p) => (file && typeof p === 'string' ? absFrom(resolve(file), p) : p); // job.json の中のパスは、そのファイルの場所から
  checkPerFormat(job.per_format, resolveFormat);
  const cuts = [];
  for (const j of [job, ...Object.values(job.per_format ?? {})]) {
    for (const k of ['image', 'logo', 'out']) if (j[k]) j[k] = here(j[k]);
    for (const c of [j.photo?.cutout, j.overrides?.photo?.cutout]) if (typeof c?.mask === 'string') { c.mask = here(c.mask); cuts.push(c); }
  }
  const nl = (s) => s.replace(/\\n/g, '\n');
  // コマンドの引数は、job.json のサイズごとの指定よりも優先する
  const given = {};
  for (const k of [...CONTENT_KEYS, 'image', 'style', 'format', 'quality', 'zoom', 'flip']) if (v[k] !== undefined) given[k] = CONTENT_KEYS.includes(k) && k !== 'logo' ? nl(v[k]) : v[k];
  for (const k of ['focus', 'subject']) if (v[k]) given[k] = v[k].split(',').map(Number);
  const finish = (src) => {
    const j = readJob({ ...src, ...given });
    if (v.was) j.price = { ...j.price, was: v.was };
    if (j.price && !j.price.value) throw new Error('was は price と一緒に指定してください');
    return j;
  };
  const source = { ...job };
  if (source.per_format === undefined || source.per_format === null) job = finish(jobFor(source));
  else {
    // image などをサイズごとに書いた job も通せるよう、サイズを重ねてから確かめる
    const first = String([].concat(given.format ?? job.format ?? 'feed')[0]).split(',')[0].trim();
    job = finish(jobFor(source, first));
  }
  const quality = job.quality ?? 92;

  const style = loadStyle(job.style ?? 'kippari', file && dirname(resolve(file)));
  const names = [].concat(job.format ?? 'feed').flatMap((f) => String(f).split(',')).map((s) => s.trim());
  const formats = [...new Set(names)].map(resolveFormat);
  const target = v.out ?? job.out ?? 'out/';
  const isDir = /[\\/]$/.test(target) || !!statSync(target, { throwIfNoEntry: false })?.isDirectory();
  const ext = isDir ? '' : extname(target);
  const mime = { '': 'png', '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' }[ext.toLowerCase()];
  if (!mime) throw new Error(`書き出せる形式は .png / .jpg / .webp です: ${target}`);
  const dir = resolve(ext ? dirname(target) : target);
  const stem = ext ? basename(target, extname(target)) : file ? basename(file, extname(file)) : basename(job.image, extname(job.image));
  const results = [], warnings = [], photo = {}, images = [];
  const paths = formats.map((f) => join(dir, `${stem}${ext && formats.length === 1 ? '' : `-${f.name}`}${ext || '.png'}`));
  const jobs = formats.map((f) => finish(jobFor(source, f.name)));
  guard(paths, [...jobs.flatMap((j) => [j.image, j.logo]), style.photo?.cutout?.mask, ...cuts.map((c) => c.mask)]);
  const notes = []; // 重なりを確かめられなかったサイズ
  for (const [i, f] of formats.entries()) {
    const r = await render(jobs[i], style, f).catch((e) => { throw formats.length > 1 ? new Error(`${f.name}: ${e.message}`, { cause: e }) : e; });
    images.push(mime === 'png' ? r.canvas.toBuffer('image/png') : r.canvas.toBuffer(`image/${mime}`, quality));
    results.push({ format: f.name, size: f.size.join('x'), path: paths[i], layout: r.layout, flipped: r.flipped });
    warnings.push(...r.warnings);
    if (r.auto) photo.auto = r.auto;
    if (r.cutout) photo.cutout = r.cutout;
    if (r.unwatched) notes.push(f.name);
  }
  // 一部のサイズだけが新しくなった状態を残さないよう、全サイズを描き終えてから書き出す
  mkdirSync(dir, { recursive: true });
  for (const [i, image] of images.entries()) writeFileSync(paths[i], image);
  out({ ok: true, style: job.style ?? 'kippari', files: results, ...(Object.keys(photo).length ? { photo } : {}), warnings: [...new Map(warnings.map((w) => [w.message, w])).values()], ...(notes.length ? { notes: [`subject がないため、文字が被写体に重なっていないかは確かめていません(${notes.join(', ')})。文字で隠したくない範囲を subject: [x, y, 幅, 高さ] で指定してください`] } : {}) });
}

async function cmdSounds() {
  const { sounds } = await import('./video/sfx.js');
  out(sounds().map(({ name, label, path }) => ({ name, label, path })));
}
async function cmdVideo(args) {
  const { makeVideo } = await import('./video/index.js');
  const { values: v, positionals: [file] } = parseArgs({ args, allowPositionals: true, options: { format: { ...str, short: 'f' }, out: { ...str, short: 'o' }, at: str, preview: { type: 'boolean' } } });
  if (!file) throw new Error('動画の指定(video.json)を渡してください。書き方は references/video.md にあります');
  out(await makeVideo(file, { out: v.out, format: v.format, preview: v.preview, at: v.at?.split(',').map(Number), guard, log: (m) => process.stderr.isTTY && console.error(m) }));
}

async function cmdRecord(args) {
  const { record } = await import('./video/record.js');
  const { values: v, positionals: [file] } = parseArgs({ args, allowPositionals: true, options: { out: { ...str, short: 'o' } } });
  if (!file) throw new Error('操作の手順(flow.json)を渡してください。書き方は references/video.md にあります');
  out(await record(file, { out: v.out, log: (m) => process.stderr.isTTY && console.error(m) }));
}

async function cmdMotions(args) {
  const { listMotions, loadMotion } = await import('./video/motion.js');
  const m = loadMotion(args[0]);
  if (args[0]) return out({ transition: m.transition, animate: m.animate });
  out({ motions: listMotions(), keyframes: [...m.frames.keys()], transitions: Object.keys(m.transitions) });
}

async function cmdCutout(args) {
  const { values: v, positionals: [file] } = parseArgs({ args, allowPositionals: true, options: { subject: str, focus: str, keep: { ...str, multiple: true }, drop: { ...str, multiple: true }, out: { ...str, short: 'o' } } });
  if (!file) throw new Error('画像を指定してください');
  const nums = (s) => s.split(',').map(Number);
  const opt = { subject: v.subject && nums(v.subject), focus: v.focus && nums(v.focus), keep: v.keep?.map(nums), drop: v.drop?.map(nums) };
  checkCutout(opt);
  const path = resolve(v.out ?? `${basename(file, extname(file))}-cutout.png`);
  if (extname(path).toLowerCase() !== '.png') throw new Error('切り抜きは .png で書き出してください');
  const check = path.replace(/\.png$/i, '-check.png');
  guard([path, check], [file]);
  const img = await loadPhoto(file), cut = separate(img, opt);
  const c = subjectCanvas(img, cut, { tight: true });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, c.toBuffer('image/png'));
  // 確認用: 抜け残りが目立つ色の上に置いた画像
  const k = Math.min(1, 1200 / Math.max(img.width, img.height)), p = createCanvas(Math.round(img.width * k), Math.round(img.height * k)), x = p.getContext('2d');
  x.fillStyle = '#FF00C8'; x.fillRect(0, 0, p.width, p.height); x.drawImage(c, 0, 0, p.width, p.height);
  writeFileSync(check, p.toBuffer('image/png'));
  out({ ok: true, path, check, quality: cut.quality, score: cut.score, bounds: cut.bounds, reasons: cut.reasons, stats: cut.stats });
}

async function cmdInspect(args) {
  if (!args[0]) throw new Error('画像を指定してください');
  const img = await loadPhoto(args[0]);
  const a = analyse(img, img.width, img.height);
  const rows = ['上', '中', '下'], cols = ['左', '中央', '右'];
  const cells = rows.flatMap((r, y) => cols.map((c, x) => {
    const rect = [x / 3, y / 3, 1 / 3, 1 / 3];
    return { place: r + c, busy: +a.busy(rect).toFixed(3), text_color: a.lum(rect)[1] > 0.36 ? '濃い文字' : '明るい文字' };
  }));
  const wide = { 上: [0, 0, 1, 0.35], 下: [0, 0.65, 1, 0.35], 左: [0, 0, 0.4, 1], 右: [0.6, 0, 0.4, 1] };
  const calm = Object.entries(wide).map(([side, r]) => ({ side, busy: +a.busy(r).toFixed(3) })).sort((x, y) => x.busy - y.busy);
  out({
    size: `${img.width}x${img.height}`,
    orientation: img.width > img.height * 1.05 ? '横長' : img.height > img.width * 1.05 ? '縦長' : '正方形',
    calmest_side: calm[0].side, sides: calm, grid: cells, main_colors: a.colors(),
    hint: 'busy は小さいほど文字を置きやすい(0.03以下なら静か)。focus は画像を見て、被写体の中心を 0〜1 で決める',
  });
}

function cmdColors(args) {
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: { on: str, style: { ...str, short: 's' }, min: str, out: { ...str, short: 'o' } } });
  if (positionals.length !== 1) throw new Error("色を1つ指定してください。例: sokyu colors '#F28C28' --on '#FFFFFF'(# があるので引用符で囲む)");
  const s = v.style && loadStyle(v.style);
  // 色はスタイルの色の名前でも指定できる
  const pick = (c) => { const h = s && Object.hasOwn(s.colors, c) ? s.colors[c] : /^[0-9a-f]{6}$/i.test(c) ? `#${c}` : c; parse(h); return h; };
  const on = [...new Set((v.on ? v.on.split(',').map((c) => pick(c.trim())) : s ? [s.colors.paper, s.colors.ink] : ['#FFFFFF', '#111111']).map((c) => c.toLowerCase()))];
  const min = v.min === undefined ? null : Number(v.min);
  if (min !== null && !(min >= 1 && min <= 21)) throw new Error('--min は 1〜21 の数で指定してください');
  const mins = min === null ? [3, 4.5] : [min], r = shades(pick(positionals[0]), on, { mins });
  let path;
  if (v.out) {
    path = resolve(v.out);
    if (extname(path).toLowerCase() !== '.png') throw new Error('一覧は .png で書き出してください');
    registerFonts();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, shadeSheet(r, mins).toBuffer('image/png'));
  }
  out({ ok: true, ...(path && { path }), ...r, hint: '明暗差の目安は、大きな文字で 3 以上、小さな文字で 4.5 以上。recommended は、その値を満たす色のうち指定した色にいちばん近いもの' });
}

function cmdStyles(args) {
  if (args[0]) return out(loadStyle(args[0]));
  out(listStyles());
}

function cmdNewStyle(args) {
  const { values: v, positionals: [name] } = parseArgs({ args, allowPositionals: true, options: { from: { type: 'string', default: 'kippari' }, project: { type: 'boolean' } } });
  if (!name || !/^[\w-]+$/.test(name)) throw new Error('スタイル名は半角の英数字・ハイフンで指定してください');
  const s = loadStyle(v.from);
  const path = join(v.project ? resolve('styles') : join(USER_DIR, 'styles'), `${name}.json`);
  if (existsSync(path)) throw new Error(`すでにあります: ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  // 変えることの多い部分だけを書き出し、残りは元のスタイルから引き継ぐ
  // 配置ごとの text と badge は全体の値より優先されるので、一緒に書き出す
  const layouts = {};
  for (const [k, l] of Object.entries(s.layouts)) if (l.text || l.badge?.size) layouts[k] = { ...(l.text && { text: l.text }), ...(l.badge?.size && { badge: { size: l.badge.size } }) };
  const body = { extends: v.from.endsWith('.json') ? resolve(v.from) : v.from, label: name, description: `${s.label ?? v.from} をもとにした自分用スタイル`, use_for: s.use_for, needs: s.needs, colors: s.colors, photo: s.photo ?? {}, text: { headline: s.text.headline }, badge: s.badge, ...(Object.keys(layouts).length && { layouts }) };
  writeFileSync(path, JSON.stringify(body, null, 2) + '\n');
  out({ ok: true, path, next: `色や文字を書き換えて、sokyu render ... -s ${name} で使えます` });
}

function cmdInstall(args) {
  const { values: v } = parseArgs({ args, options: { dir: { type: 'string', multiple: true } } });
  const dirs = v.dir?.map((d) => resolve(d)) ?? [
    join(homedir(), '.agents', 'skills'), // Codex(ChatGPTデスクトップ / CLI / IDE)と Gemini CLI
    join(homedir(), '.gemini', 'config', 'skills'), // Antigravity
  ];
  // このフォルダへのリンクを作る。既にあるファイルやフォルダは消さない
  const here = realpathSync(ROOT);
  const ready = (to) => existsSync(to) && realpathSync(to) === here;
  for (const d of dirs) { const to = join(d, 'sokyu'); if (lstatSync(to, { throwIfNoEntry: false }) && !ready(to)) throw new Error(`別の内容があるため中止しました: ${to}`); }
  const done = dirs.map((d) => {
    const to = join(d, 'sokyu');
    if (ready(to)) return { path: to, status: 'already_installed' };
    mkdirSync(d, { recursive: true });
    symlinkSync(here, to, 'dir');
    return { path: to, status: 'linked' };
  });
  out({ ok: true, installed: done });
}
