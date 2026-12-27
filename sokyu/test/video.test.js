// 動画の書き出し: できたMP4を ffmpeg で読み戻して確かめる。1本ごとに書き出すので、回数は少なくする
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fc, runs, plainText, real } from './support/gen.js';
import { draw, landscape, pack, save, solid } from './support/draw.js';
import { FFPROBE, Clip, Encoder, probe, ready } from '../src/video/ffmpeg.js';
import { Scene } from '../src/video/scene.js';
import { loadMotion } from '../src/video/motion.js';
import { makeVideo } from '../src/video/index.js';
import { readJob } from '../src/check.js';
import { loadStyle } from '../src/style.js';
import { resolveFormat } from '../src/formats.js';

const has = !spawnSync('ffmpeg', ['-version']).error, chrome = process.env.SOKYU_CHROME || (existsSync('/usr/bin/google-chrome') && '/usr/bin/google-chrome') || (process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app') && 'mac');
const skip = has ? false : 'ffmpeg がありません', dir = mkdtempSync(join(tmpdir(), 'sokyu-vt-'));
let count = 0;
const clips = [], open = (...a) => { const c = new Clip(...a); clips.push(c); return c; };
after(() => { clips.forEach((c) => c.close()); rmSync(dir, { recursive: true, force: true }); }); // 失敗したときも ffmpeg と書き出しを残さない
const put = (o) => { const f = join(dir, `v${count++}.json`); writeFileSync(f, JSON.stringify(o)); return f; };
const make = (o, more) => makeVideo(put(o), { out: join(dir, `o${count++}`) + '/', ...more });
const px = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3);
const close = (a, b, e, m) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= e), `${m ?? ''} ${a} ≠ ${b}`);
/** n コマ目の明るさが n で決まる動画 */
const shade = (n) => 20 + n * 7;
async function ramp(frames, fps, sound) {
  const path = join(dir, `ramp${count++}.mp4`), c = createCanvas(320, 240), x = c.getContext('2d');
  const tone = sound && join(dir, 'tone.wav'); if (sound && !existsSync(tone)) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=440:d=4', tone]);
  const e = new Encoder(path, { width: 320, height: 240, fps, total: frames / fps, crf: 8, sounds: sound ? [{ path: tone, at: 0, length: frames / fps }] : [] });
  for (let i = 0; i < frames; i++) { x.fillStyle = `rgb(${shade(i)},${shade(i)},${shade(i)})`; x.fillRect(0, 0, 320, 240); await e.add(c.data()); }
  await e.finish(); return path;
}
const diff = (a, b) => { const [p, q] = [a, b].map((c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data); let m = 0, s = 0; for (let i = 0; i < p.length; i++) { const d = Math.abs(p[i] - q[i]); s += d; if (d > m) m = d; } return { max: m, mean: s / p.length }; };

test('動かさないシーンは、静止画の書き出しと同じ絵になり、文字を分けても変わらない', async () => {
  const style = fc.constantFrom('kippari', 'shizuka', 'tokka', 'yawaraka', 'shuyaku'), size = fc.constantFrom('square', 'story', 'ogp');
  await fc.assert(fc.asyncProperty(style, size, plainText(2, 8), plainText(2, 8), fc.constantFrom(null, 'chars', 'lines'), async (name, f, headline, sub, split) => {
    const content = { image: name === 'shuyaku' ? pack : landscape, headline, sub, price: '980円', cta: '見る', badge: '新作' }, fmt = resolveFormat(f), st = loadStyle(name);
    const still = await draw(content, name, f), s = await new Scene({ number: 1, job: readJob(content), style: st, motion: loadMotion('nashi'), animate: split ? { headline: { split }, sub: { split } } : {}, layers: [], duration: 3 }, { fmt, fps: 30, dir, filters: '' }).build();
    const c = createCanvas(...fmt.size); await s.draw(c.getContext('2d'), 30);
    const d = diff(still.canvas, c); // 半透明の縁は、層を分けた分だけ丸めの差が出る
    assert.ok(d.mean < 0.5 && d.max <= 12, `${name} ${f} ${JSON.stringify(d)}`);
  }), runs(8));
});
test('動画から取り出すコマは、開始位置と速さから決まるコマと一致する', { skip }, async () => {
  const path = await ramp(30, 30), info = await probe(path);
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 12 }), fc.constantFrom(1, 2), fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: 5 }), fc.boolean(), async (from, speed, order, loop) => {
    const clip = open(path, info, { fps: 30, start: from / 30, speed, loop, width: 320, height: 240, filters: '' });
    for (const n of order) { const k = loop ? n % clip.length : Math.min(n, clip.length - 1); const [v] = px(await clip.at(n), 100, 100), want = Math.min(29, from + k * speed); assert.ok(Math.abs(v - shade(want)) <= 7 * (speed > 1 ? 1.4 : 0.4), `${n}: ${v} ≠ ${shade(want)}`); }
    clip.close();
  }), runs(8));
});
const filters = has ? await ready() : '', x265 = has && /libx265/.test(spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout);
test('HDRの動画は、灰色と白がふつうの動画の明るさになり、明るい順が変わらない', { skip: skip || (/ zscale /.test(filters) && x265 ? false : 'zscale か libx265 がありません') }, async () => {
  const seen = [];
  // HLG の信号の強さ。規格では、0.38 が標準の灰色、0.75 が紙の白
  for (const [level, lo, hi] of [[0.1, 5, 45], [0.38, 95, 135], [0.75, 225, 250], [1, 245, 255]]) {
    const path = join(dir, `hdr${level}.mp4`);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=black:s=128x128:r=10:d=0.4,format=yuv420p10le,geq=lum=${Math.round(64 + 876 * level)}:cb=512:cr=512`, '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', path]);
    const info = await probe(path); assert.ok(info.hdr);
    const [r, g, b] = px(await open(path, info, { fps: 10, width: 128, height: 128, filters }).at(1), 60, 60);
    assert.ok(r >= lo && r <= hi && Math.abs(r - g) <= 3 && Math.abs(g - b) <= 3, `${level}: ${[r, g, b]}`); seen.push(r);
  }
  assert.ok(seen.every((v, i) => !i || v > seen[i - 1]));
});
test('書き出した動画は、指定した大きさ・長さ・色・音になる', { skip }, async () => {
  const clip = await ramp(30, 30, true);
  await fc.assert(fc.asyncProperty(fc.integer({ min: 40, max: 215 }), fc.integer({ min: 40, max: 215 }), fc.constantFrom('push-left 200ms', 'fade 300ms', 'none'), fc.boolean(), async (r, b, transition, sound) => {
    const hex = `#${[r, 90, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    const o = await make({ format: '400x300', fps: 30, motion: 'nashi', scenes: [{ background: hex, duration: '600ms' }, { video: clip, duration: '1s', transition, sound }] });
    const [f] = o.files, info = await probe(f.path), cut = transition === 'none' ? 0 : parseInt(transition.split(' ')[1]) / 1000;
    assert.deepEqual([info.width, info.height, info.audio], [400, 300, sound]);
    assert.ok(Math.abs(info.duration - (1.6 - cut)) < 0.02, `${info.duration}`);
    const tags = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=color_space,color_transfer,color_primaries,color_range', '-of', 'json', f.path], { encoding: 'utf8' })).streams[0];
    assert.deepEqual([tags.color_space, tags.color_transfer, tags.color_primaries, tags.color_range], ['bt709', 'bt709', 'bt709', 'tv']);
    const c = open(f.path, info, { fps: 30, width: 400, height: 300, filters: '' });
    close(px(await c.at(2), 200, 150), [r, 90, b], 5, '色'); c.close();
  }), runs(5));
});
test('切り替えの途中では、前後のシーンが指定どおりに並ぶ', { skip }, async () => {
  const job = { format: '400x400', motion: 'nashi', scenes: [{ background: '#c02020', duration: '1s' }, { background: '#2020c0', duration: '1s', transition: 'push-left 400ms linear' }] };
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 11 }), async (k) => {
    const o = await make(job, { at: [0.6 + k / 30] }), img = await loadImage(o.files[0].stills[0]), c = createCanvas(400, 400); c.getContext('2d').drawImage(img, 0, 0);
    const edge = 400 * (1 - k / 12); if (edge > 6) close(px(c, Math.floor(edge) - 4, 200), [192, 32, 32], 2); if (edge < 394) close(px(c, Math.ceil(edge) + 4, 200), [32, 32, 192], 2);
  }), runs(4));
});
test('読めない文字と、隠れた文字と、短すぎる表示を知らせる', { skip }, async () => {
  const codes = async (o) => (await make({ format: 'square', motion: 'nashi', ...o }, { preview: true })).warnings.map((w) => w.code), style = { overrides: { text: { headline: { color: 'paper' } }, layouts: { tall: { groups: [{ rect: [0.1, 0.1, 0.8, 0.4], items: ['headline'] }] } } } };
  const [ok, bad, hidden, fast] = await Promise.all([
    codes({ background: '#101010', headline: '春の海', ...style }), codes({ background: '#f4f4f4', headline: '春の海', ...style }),
    codes({ background: '#101010', headline: '春の海', ...style, layers: [{ image: solid('#ff0000'), at: [0.3, 0.2], width: 0.6, order: 'front' }] }),
    codes({ background: '#101010', headline: '春の海', ...style, duration: '1s', animate: { headline: 'fade-in 900ms' } }),
  ]);
  assert.deepEqual(ok, []); assert.ok(bad.includes('low_contrast')); assert.ok(hidden.includes('text_hidden')); assert.ok(fast.includes('too_fast'));
});
test('場面の切り替え中は、文字を読める時間に数えない', { skip }, async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 3, max: 9 }), fc.constantFrom('push-left', 'fade', 'wipe-up'), async (d, name) => {
    // 目安は8文字で1.4秒。2秒の場面で、前後の切り替えを引いた残りと比べる
    const page = (headline) => ({ background: '#f4eee2', headline, duration: '2s' }), move = { format: 'square', style: 'shizuka', motion: 'nashi', transition: `${name} ${d}00ms linear`, scenes: [page('春'), page('春の海を見に行く'), page('夏')] };
    const slow = (await make(move, { preview: true })).warnings.filter((w) => w.code === 'too_fast' && /シーン2/.test(w.message));
    assert.equal(slow.length > 0, 2 - (2 * d) / 10 < 1.35, `${name} ${d}00ms`);
  }), runs(6));
});
test('短い間だけ文字を隠すものも、いつ横切っても知らせる', { skip }, async () => {
  const red = solid('#ff0000'), layouts = { tall: { groups: [{ rect: [0.1, 0.1, 0.8, 0.4], items: ['headline'] }] } };
  await fc.assert(fc.asyncProperty(real(0.2, 6), real(0.3, 0.8), fc.boolean(), async (at, stay, over) => {
    const states = [{ at, opacity: 1, transition: 'all 0ms' }, { at: at + stay, opacity: 0, transition: 'all 0ms' }];
    const layer = { image: red, at: [0.3, over ? 0.2 : 0.9], width: 0.6, order: 'front', animate: { animation: 'none', style: { opacity: 0 }, states } };
    const r = await make({ format: 'square', motion: 'nashi', background: '#101010', headline: '春の海', duration: '7s', overrides: { text: { headline: { color: 'paper' } }, layouts }, layers: [layer] }, { preview: true });
    assert.equal(r.warnings.some((w) => w.code === 'text_hidden'), over, `${at} ${stay}`);
  }), runs(6));
});
test('文字の面は、指定がなければ、載せる文字と一緒に出て一緒に動く', async () => {
  const fmt = resolveFormat('story'), job = readJob({ image: solid('#ffffff'), headline: '春の海', cta: '見る' });
  const build = (motion, animate = {}) => new Scene({ number: 1, job, style: loadStyle('kippari'), motion: loadMotion(motion), animate, layers: [], duration: 3 }, { fmt, fps: 30, dir, filters: '' }).build();
  for (const motion of ['shizuka', 'hazumu', 'kireme', 'nashi']) for (const animate of [{}, { cta: 'pop 400ms ease-out 1s' }, { cta: { out: 'fade-out 300ms' } }]) {
    const s = await build(motion, animate), box = s.elements.find((e) => e.kind === 'box'), cta = s.elements.find((e) => e.name === 'cta');
    assert.equal(box.spec, cta.spec); assert.equal(box.box, cta.box);
  }
  const own = await build('shizuka', { boxes: 'none' }); assert.equal(own.elements.find((e) => e.kind === 'box').spec.anims.length, 0); // 書いた指定が優先
});
test('つながらない動きは、動画を作り始める前に、要素の名前を付けて知らせる', { skip }, async () => {
  const base = { format: '400x300', image: landscape, headline: '春', duration: '4s' }, turn = { 'transform': 'rotate(4deg)' };
  for (const [o, re] of [
    [{ animate: { photo: { animation: 'none', style: { transform: 'scale(1.1)' }, states: [{ at: '3.8s', transition: 'all 100ms', ...turn }] } } }, /animate\.photo: .*scale と rotate/],
    [{ keyframes: { tip: { to: turn } }, animate: { headline: { animation: 'none', style: { transform: 'scale(1.1)' }, out: 'tip 100ms' } } }, /animate\.headline: .*scale と rotate/],
    [{ keyframes: { hole: { to: { 'clip-path': 'circle(50%)' } } }, transitions: { bad: { enter: 'hole' } }, image: undefined, headline: undefined, duration: undefined, scenes: [landscape, { image: landscape, transition: 'bad 200ms' }] }, /シーン2 の transition: clip-path/],
  ]) { const logs = []; await assert.rejects(make({ ...base, ...o }, { log: (m) => logs.push(m) }), re); assert.deepEqual(logs, []); }
});
test('入力の動画を上書きせず、失敗しても途中のファイルを残さない', { skip }, async () => {
  const clip = await ramp(10, 30), before = readFileSync(clip), run = (...a) => spawnSync('node', [resolve('bin/sokyu.js'), 'video', ...a], { encoding: 'utf8' });
  assert.match(run(put({ video: clip, format: '400x300' }), '-o', clip).stderr, /上書き/); assert.deepEqual(readFileSync(clip), before);
  for (const [o, re] of [[{ video: clip, start: '9s' }, /長さ/], [{ image: landscape, video: clip }, /どれか1つ/], [{ background: '#fff' }, /RRGGBB/], [{ background: '#ffffff', animate: { hedline: 'none' } }, /hedline/], [{ scenes: [{ background: '#ffffff', duration: '300ms' }, { background: '#ffffff', transition: 'fade 2s' }] }, /切り替え/]]) await assert.rejects(make({ format: '400x300', ...o }), re, JSON.stringify(o));
  assert.ok(!readdirSync(dir).some((f) => f.startsWith('.')));
});
test('どのサイズに誤りがあっても、何も書き出さず、そのサイズの名前を知らせる', { skip }, async () => {
  const sizes = ['400x300', '300x400'], good = { background: '#ffffff', headline: '春', duration: '200ms', format: sizes }, bad = { overrides: { text: { headline: { font: 'NoSuch' } } } };
  const out = join(dir, 'all/'), all = () => (existsSync(out) ? readdirSync(out).sort().map((f) => [f, readFileSync(join(out, f)).toString('base64')]) : []);
  const go = async (o, more) => makeVideo(put(o), { out, ...more });
  const stop = async () => { for (const name of sizes) for (const more of [{}, { preview: true }, { at: [0] }]) await assert.rejects(go({ ...good, headline: '夏', per_format: { [name]: bad } }, more), new RegExp(`^Error: ${name}: .*font`)); };
  await stop(); assert.deepEqual(all(), []);
  const logs = []; await assert.rejects(go({ ...good, per_format: { [sizes[1]]: bad } }, { log: (m) => logs.push(m) }), /^Error: 300x400: /); assert.deepEqual(logs, []); // 1つ目のサイズも描き始めない
  await go(good); const before = all(); assert.equal(before.length, 4);
  await stop(); assert.deepEqual(all(), before); // 前に書き出したものは、失敗したときも元のまま残す
});
test('撮影では、機械の速さによらず、ページの動きが動画の時刻どおりに進む', { skip: skip || (chrome ? false : 'Chromeがありません') }, async () => {
  if (chrome !== 'mac') process.env.SOKYU_CHROME = chrome;
  const { record } = await import('../src/video/record.js'), page = join(dir, 'p.html');
  writeFileSync(page, '<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;background:#fff}#b{width:200px;height:50px;background:#000;transform-origin:0 0;transform:scaleX(0);transition:transform 1s linear}.on #b{transform:none}#c{width:200px;height:50px;background:#00f}</style><div id=b></div><div id=c></div><script>c.onclick=()=>document.body.className="on";setInterval(()=>{c.style.background="#0a0"},1500)</script>');
  const f = join(dir, 'flow.json'); writeFileSync(f, JSON.stringify({ url: 'p.html', pointer: false, device: { width: 200, height: 200, scale: 1 }, steps: [{ wait: '0.2s' }, { tap: '#c', then: '1.6s' }] }));
  const r = await record(f, { out: join(dir, 'rec.mp4') }), clip = open(r.path, await probe(r.path), { fps: 30, width: 200, height: 200, filters: '' }), width = [];
  for (const t of [0.55, 0.8, 1.05]) { const c = await clip.at(Math.round(t * 30)), d = c.getContext('2d').getImageData(0, 20, 200, 1).data; let n = 0; for (let i = 0; i < 200; i++) if (d[i * 4] < 128) n++; width.push(n); }
  assert.ok(Math.abs(width[1] - width[0] - 50) <= 9 && Math.abs(width[2] - width[1] - 50) <= 9, `${width}`); // 0.25秒で 1/4 ずつ伸びる
  close(px(await clip.at(3), 100, 75), [0, 0, 255], 12); close(px(await clip.at(52), 100, 75), [0, 170, 0], 12); clip.close();
});
