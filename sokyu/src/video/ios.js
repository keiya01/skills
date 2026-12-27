// iOSアプリの操作を、シミュレータの上で自動で行い、動画にする。操作は Maestro、録画は Xcode 付属の simctl
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { absFrom } from '../render.js';
import { seconds } from './css.js';
import { Clip, Encoder, probe, steady } from './ffmpeg.js';
import { arrange, watch } from './pace.js';
import { ripple, saveMarks } from './marks.js';

const run = promisify(execFile);
const TOP = ['app', 'install', 'device', 'setup', 'steps', 'fps', 'pointer', 'out', 'locale', 'color_scheme', '$comment'];
const STEPS = { wait: [], tap: ['nth', 'sound'], type: ['text', 'duration', 'nth'], press: ['sound'], swipe: ['in', 'duration'], waitFor: [] };
const OWN = 'sokyu-record', IDLE = '__sokyu_wait__';

export function checkApp(flow) {
  for (const k of Object.keys(flow)) if (!TOP.includes(k)) throw new Error(`iOSアプリの撮影に "${k}" という項目はありません。使えるもの: ${TOP.slice(0, -1).join(', ')}`);
  if (typeof flow.app !== 'string' || !/^[\w-]+(\.[\w-]+)+$/.test(flow.app)) throw new Error('app に、アプリの Bundle ID(例: com.apple.reminders)を指定してください');
  for (const k of ['install', 'device', 'locale']) if (flow[k] !== undefined && typeof flow[k] !== 'string') throw new Error(`${k} は文字で指定してください`);
  if (flow.install && !/\.app\/?$/.test(flow.install)) throw new Error('install には、シミュレータ用にビルドした .app を指定してください');
  if (flow.color_scheme !== undefined && !['light', 'dark'].includes(flow.color_scheme)) throw new Error('color_scheme は "light" か "dark" で指定してください');
  if (!Array.isArray(flow.steps) || !flow.steps.length) throw new Error('steps に、操作を1つ以上並べてください');
  if (flow.setup !== undefined && !Array.isArray(flow.setup)) throw new Error('setup は、撮影の前に済ませる操作の配列にしてください');
  for (const part of ['setup', 'steps']) (flow[part] ?? []).forEach((s, i) => {
    const at = `${part}[${i}]`, kind = s && kindOf(s);
    if (!kind) throw new Error(`${at} の操作が分かりません。iOSアプリで使えるもの: ${Object.keys(STEPS).join(', ')}${s && Object.hasOwn(s, 'scroll') ? '(scroll の代わりに swipe を使ってください)' : ''}`);
    for (const k of Object.keys(s)) if (k !== kind && !STEPS[kind].includes(k) && !['then', '$comment'].includes(k)) throw new Error(`${at} に "${k}" は使えません(${kind} で使えるもの: ${[...STEPS[kind], 'then'].join(', ')})`);
    if (kind === 'type' && (typeof s.text !== 'string' || !s.text)) throw new Error(`${at}.text に、入力する文字を指定してください`);
    if (kind === 'swipe' && !['up', 'down', 'left', 'right'].includes(s.swipe)) throw new Error(`${at}.swipe は up / down / left / right で指定してください`);
    for (const k of ['then', 'duration', ...(kind === 'wait' ? ['wait'] : [])]) if (s[k] !== undefined && !(seconds(s[k], `${at}.${k}`) >= 0)) throw new Error(`${at}.${k} は0秒以上にしてください`);
    if (['tap', 'waitFor', 'press'].includes(kind) || s.in !== undefined) target(s.in ?? s[kind], at);
    if (kind === 'type' && s.type !== '') target(s.type, at);
  });
}
const kindOf = (s) => Object.keys(STEPS).find((k) => Object.hasOwn(s, k));

/** "新規"(表示や読み上げの文字)、"/正規表現/"、"id=Return"、"50%,40%"(画面での位置) を Maestro の指定にする */
export function target(src, at = 'target', nth) {
  if (typeof src !== 'string' || !src.trim()) throw new Error(`${at} の相手は、"新規"、"id=名前"、"/正規表現/"、"50%,40%" のどれかで指定してください`);
  const more = nth === undefined ? {} : { index: nth }, point = /^(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%$/.exec(src);
  if (point) return { point: `${Math.round(point[1])}%,${Math.round(point[2])}%` };
  if (src.startsWith('id=')) return { id: exact(src.slice(3)), ...more };
  const re = /^\/(.+)\/$/s.exec(src);
  return { text: re ? re[1] : exact(src.replace(/^text=/, '')), ...more };
}
const exact = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'); // Maestro は文字を正規表現として読む

/** 手順を Maestro の命令にする。jobs は、どの命令がどの手順のものかの控え */
export function commands(steps) {
  const list = [], jobs = [];
  const add = (name, body, job) => { list.push({ [name]: { ...body, label: `sokyu ${list.length}` } }); jobs.push(job); };
  const idle = (s, job) => add('extendedWaitUntil', { visible: IDLE, timeout: Math.round(s * 1000), optional: true }, job); // 決まった秒数だけ待つ命令がないので、出てこない文字を待つ
  idle(4, { kind: 'lead' }); // 録画が始まるのを待つ
  steps.forEach((s, step) => {
    const kind = kindOf(s), then = s.then === undefined ? null : seconds(s.then, 'then');
    if (kind === 'wait') idle(seconds(s.wait, 'wait'), { kind, step, length: seconds(s.wait, 'wait') });
    else if (kind === 'tap') add('tapOn', target(s.tap, '', s.nth), { kind, step, target: s.tap, sound: s.sound, then });
    else if (kind === 'press') add('pressKey', { key: s.press }, { kind, step, target: s.press, sound: s.sound, then });
    else if (kind === 'swipe') add('swipe', { ...(s.in && { from: target(s.in) }), direction: s.swipe.toUpperCase(), duration: Math.round(seconds(s.duration ?? 0.4, 'duration') * 1000) }, { kind, step, then });
    else if (kind === 'waitFor') add('extendedWaitUntil', { visible: target(s.waitFor), timeout: 30000 }, { kind, step, then });
    else { // まとめて入力すると、何文字かが同じコマに出る。1字ずつ分けて打ち、あとで間隔をそろえる
      if (s.type !== '') add('tapOn', target(s.type, '', s.nth), { kind: 'tap', step, target: s.type, then: null });
      // キーボードが出そろう前に打ち始めると、文字が先に出てしまう。どのキーボードにもある改行か削除のキーを待つ
      add('extendedWaitUntil', { visible: { id: '(?i)(return|delete)' }, timeout: 10000, optional: true }, { kind: 'rest', step });
      add('waitForAnimationToEnd', { timeout: 3000 }, { kind: 'rest', step });
      const chars = Array.from(new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(s.text), (q) => q.segment), each = s.duration === undefined ? 0.12 : seconds(s.duration, 'duration') / chars.length;
      chars.forEach((c, k) => add('inputText', { text: c.replace(/\$\{/g, '\\${') }, { kind: 'key', step, char: c, each, then: k === chars.length - 1 ? then : null }));
    }
    if (then !== null && then > 1) idle(then, { kind: 'rest', step });
  });
  idle(2.5, { kind: 'rest' }); // 最後の操作のあとの動きも撮る
  return { list, jobs };
}

const simctl = async (...a) => {
  try { return (await run('xcrun', ['simctl', ...a], { maxBuffer: 1e8 })).stdout; } catch (e) { throw new Error(e.code === 'ENOENT' ? 'xcrun がありません。iOSアプリの撮影には、Xcode を入れたMacが必要です' : `simctl ${a[0]} が失敗しました: ${(e.stderr || e.message).trim().split('\n').slice(-2).join(' ')}`); }
};
async function findMaestro() {
  const list = [process.env.SOKYU_MAESTRO, 'maestro', join(homedir(), '.maestro', 'bin', 'maestro')].filter(Boolean);
  for (const m of list) try { await run(m, ['--version'], { env: { ...process.env, ...QUIET } }); return m; } catch (e) { if (m === process.env.SOKYU_MAESTRO) throw new Error(`SOKYU_MAESTRO の Maestro を実行できません(Java 17 以上も必要です): ${e.message.split('\n')[0]}`); }
  throw new Error('Maestro が見つかりません。https://github.com/mobile-dev-inc/maestro の手順で入れるか、SOKYU_MAESTRO に場所を指定してください(Java 17 以上も必要です)');
}
const QUIET = { MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true', MAESTRO_DRIVER_STARTUP_TIMEOUT: process.env.MAESTRO_DRIVER_STARTUP_TIMEOUT ?? '240000' };

/** 撮影に使うシミュレータ。指定がなければ専用のものを使い、ほかのシミュレータには触らない */
async function pickDevice({ device = OWN, locale = 'ja_JP' }) {
  const all = Object.entries(JSON.parse(await simctl('list', 'devices', 'available', '-j')).devices).flatMap(([os, l]) => l.map((d) => ({ ...d, os })));
  const hit = all.filter((d) => d.udid === device || d.name === device).sort((a, b) => (b.state === 'Booted') - (a.state === 'Booted'))[0];
  if (hit) return { udid: hit.udid, name: hit.name, running: hit.state === 'Booted' };
  if (device !== OWN) throw new Error(`シミュレータ "${device}" がありません。あるもの: ${[...new Set(all.map((d) => d.name))].join(', ') || 'なし'}`);
  const runtimes = JSON.parse(await simctl('list', 'runtimes', 'available', '-j')).runtimes.filter((r) => /iOS/.test(r.identifier));
  if (!runtimes.length) throw new Error('iOSのシミュレータが入っていません。Xcode の Settings > Components から入れてください');
  const newer = (a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }), phone = (r) => (r.supportedDeviceTypes ?? []).filter((d) => /^iPhone/.test(d.name)).sort((a, b) => / Pro$/.test(b.name) - / Pro$/.test(a.name) || b.name.localeCompare(a.name, 'en', { numeric: true }))[0];
  const r = runtimes.sort(newer).sort((a, b) => / Pro$/.test(phone(b)?.name) - / Pro$/.test(phone(a)?.name)).find(phone); // 画面の形が標準的な Pro を優先
  if (!r) throw new Error('使える iPhone のシミュレータがありません');
  const udid = (await simctl('create', OWN, phone(r).identifier, r.identifier)).trim();
  await simctl('bootstatus', udid, '-b');
  await simctl('spawn', udid, 'defaults', 'write', '-g', 'AppleLanguages', '-array', locale.split(/[-_]/)[0]);
  await simctl('spawn', udid, 'defaults', 'write', '-g', 'AppleLocale', locale.replace('-', '_'));
  await simctl('shutdown', udid);
  return { udid, name: OWN, running: false, created: true };
}

const files = (dir, name) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name), name) : f.name === name ? [join(dir, f.name)] : [])) : []);

/** Maestro を動かす。film があれば、流れが始まったところから録画する */
async function perform(maestro, udid, app, { list, jobs }, dir, part, film) {
  const flow = join(dir, `${part}.yaml`), results = join(dir, `${part}-out`);
  writeFileSync(flow, `appId: ${app}\n---\n${JSON.stringify(list, null, 1)}\n`); // JSON は YAML としても読める
  let rec = null, from = null, said = '';
  const stopped = (p) => new Promise((ok) => { if (p.exitCode !== null || p.signalCode !== null) ok(); else p.once('exit', ok); });
  const film1 = () => {
    rec = spawn('xcrun', ['simctl', 'io', udid, 'recordVideo', '--codec', 'h264', '--mask', 'ignored', '--force', film], { stdio: ['ignore', 'ignore', 'pipe'] });
    rec.on('error', () => {}); rec.stderr.on('data', (d) => { if (from === null && /Recording started/.test(d)) from = Date.now(); });
  };
  const m = spawn(maestro, ['--device', udid, 'test', '--no-ansi', '--test-output-dir', results, flow], { env: { ...process.env, ...QUIET }, stdio: ['ignore', 'pipe', 'pipe'] });
  const hear = (d) => { said = (said + d).slice(-4000); if (film && !rec && /Flow/.test(said)) film1(); };
  m.stdout.on('data', hear); m.stderr.on('data', hear);
  const code = await new Promise((ok, ng) => { m.on('error', ng); m.on('close', ok); });
  if (rec) { rec.kill('SIGINT'); const late = setTimeout(() => rec.kill('SIGKILL'), 60000); await stopped(rec); clearTimeout(late); }
  const [log] = files(results, 'commands.json'), done = log ? JSON.parse(readFileSync(log, 'utf8')) : [];
  const byLabel = new Map(done.map((c) => [Object.values(c.command ?? {})[0]?.label, c.metadata]));
  const timed = list.map((c, i) => byLabel.get(`sokyu ${i}`));
  if (code) {
    const i = timed.findIndex((q) => q?.status === 'FAILED'), step = jobs[i]?.step;
    throw new Error(i >= 0 && step !== undefined ? `${part}[${step}]: 操作できませんでした。相手の文字や画面の状態を確かめてください: ${JSON.stringify(Object.values(list[i])[0])}` : `Maestro が止まりました: ${said.trim().split('\n').slice(-4).join(' ')}`);
  }
  if (!film) return null;
  if (from === null || !existsSync(film)) throw new Error('シミュレータの録画を始められませんでした');
  if (timed.some((q) => !Number.isFinite(q?.timestamp))) throw new Error('Maestro の記録から、操作の時刻を読み取れません。Maestro の版が対応していないかもしれません');
  // 触れた位置は、記録の「Try tapping at (x, y)」から読む。時刻は1日の中の時刻だけが書かれている
  const day = new Date(from), touches = files(results, 'maestro.log').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/^(\d\d):(\d\d):(\d\d)\.(\d{3}).*Try tapping at \((\d+), (\d+)\)/gm)].map((q) => {
    let at = new Date(day).setHours(+q[1], +q[2], +q[3], +q[4]); if (at < from - 432e5) at += 864e5;
    return { at, x: +q[5], y: +q[6] };
  }));
  return jobs.map((j, i) => {
    const start = timed[i].timestamp, end = timed[i + 1]?.timestamp ?? start + timed[i].duration, touch = j.kind === 'tap' ? touches.findLast((q) => q.at >= start && q.at < end) : null;
    return { ...j, start: ((touch?.at ?? start) - from) / 1000, ...(touch && { x: touch.x, y: touch.y }) };
  });
}

export async function recordApp(flow, { base, out, fps, log = () => {} }) {
  checkApp(flow);
  if (process.platform !== 'darwin' && !process.env.SOKYU_IOS_TEST) throw new Error('iOSアプリの撮影は、Xcode を入れたMacで使えます');
  const maestro = await findMaestro(), dir = mkdtempSync(join(tmpdir(), 'sokyu-ios-')), dev = await pickDevice(flow), { udid } = dev;
  let clip = null, enc = null;
  try {
    await simctl('bootstatus', udid, '-b');
    if (flow.install) await simctl('install', udid, absFrom(base, flow.install));
    await simctl('ui', udid, 'appearance', flow.color_scheme ?? 'light');
    await simctl('status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--wifiBars', '3', '--cellularBars', '4', '--dataNetwork', 'wifi');
    await simctl('terminate', udid, flow.app).catch(() => {});
    await simctl('launch', udid, flow.app);
    if (flow.setup?.length) { log('準備の操作をしています'); await perform(maestro, udid, flow.app, commands(flow.setup), dir, 'setup'); }
    log('操作しながら撮っています');
    const raw = join(dir, 'raw.mp4'), jobs = await perform(maestro, udid, flow.app, commands(flow.steps), dir, 'steps', raw);
    const scale = Number(await simctl('getenv', udid, 'SIMULATOR_MAINSCREEN_SCALE').catch(() => '')) || 3;
    log('間を詰めて並べ直しています');
    const even = join(dir, 'even.mp4'); await steady(raw, even, 60); // 録画はコマの間隔が不ぞろいなので、先にそろえる
    const info = await probe(even), plan = arrange(jobs, await watch(even, info, scale), { from: 60, fps });
    const W = info.width - (info.width % 2), H = info.height - (info.height % 2), canvas = createCanvas(W, H), ctx = canvas.getContext('2d'), taps = plan.taps.filter((t) => t.x !== undefined);
    clip = new Clip(even, info, { fps: 60, width: W, height: H, filters: '' }); enc = new Encoder(out, { width: W, height: H, fps, crf: 14 });
    for (const [n, i] of plan.frames.entries()) {
      ctx.drawImage(await clip.at(i), 0, 0, W, H);
      if (flow.pointer !== false) for (const t of taps) ripple(ctx, t.x * scale, t.y * scale, (n / fps - t.at + 0.13) / 0.55, scale);
      await enc.add(canvas.data());
    }
    await enc.finish(); enc = null;
    const marks = { taps: plan.taps.map((t) => ({ at: t.at, ...(t.x !== undefined && { x: +((t.x * scale) / W).toFixed(3), y: +((t.y * scale) / H).toFixed(3) }), target: t.target, ...(t.sound && { sound: t.sound }) })), keys: plan.keys };
    saveMarks(out, marks);
    return { ok: true, path: out, size: `${W}x${H}`, fps, seconds: +(plan.frames.length / fps).toFixed(2), recorded_seconds: +info.duration.toFixed(1), device: dev.name, ...marks, ...(plan.warnings.length && { warnings: plan.warnings }) };
  } finally {
    clip?.close(); enc?.abort();
    await simctl('status_bar', udid, 'clear').catch(() => {});
    if (!dev.running) await simctl('shutdown', udid).catch(() => {}); // 撮影のために起動したものだけを止める
    if (process.env.SOKYU_KEEP) log(`途中のファイル: ${dir}`); else rmSync(dir, { recursive: true, force: true });
  }
}
