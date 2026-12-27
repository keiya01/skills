// iOSアプリの撮影: 並べ直しは性質で、全体の流れは simctl と Maestro の代役で確かめる
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { fc, runs } from './support/gen.js';
import { arrange, watch } from '../src/video/pace.js';
import { checkApp, commands, target } from '../src/video/ios.js';
import { Clip, Encoder, probe } from '../src/video/ffmpeg.js';
import { makeVideo } from '../src/video/index.js';
import { record } from '../src/video/record.js';

const skip = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg がありません' : false, dir = mkdtempSync(join(tmpdir(), 'sokyu-iost-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} ≠ ${b}`);

/** 操作のあと遅れて画面が変わる録画。tap は変化の長さ、key は1コマだけの変化 */
const scene = fc.array(fc.record({ key: fc.boolean(), lag: fc.integer({ min: 10, max: 80 }), length: fc.integer({ min: 1, max: 40 }), rest: fc.integer({ min: 40, max: 120 }) }), { minLength: 1, maxLength: 8 }).map((list) => {
  const changed = Array(120).fill(false), jobs = [];
  for (const [step, s] of list.entries()) {
    const start = changed.length, n = s.key ? 1 : s.length;
    changed.push(...Array(s.lag).fill(false), ...Array(n).fill(true), ...Array(s.rest).fill(false));
    jobs.push({ kind: s.key ? 'key' : 'tap', step: s.key ? 'k' : step, char: 'あ', each: 0.12, start: start / 60, x: 1, y: 1, target: 't', then: null, hit: start + s.lag, end: start + s.lag + n - 1 });
  }
  return { changed, jobs };
});
test('並べ直しても順番は変わらず、触れた時刻と文字の時刻は、画面が変わったコマに合う', () => fc.assert(fc.property(scene, ({ changed, jobs }) => {
  const p = arrange(jobs, changed), taps = jobs.filter((j) => j.kind === 'tap'), keys = jobs.filter((j) => j.kind === 'key');
  assert.ok(p.frames.every((v, i) => v >= 0 && v < changed.length && (!i || v >= p.frames[i - 1])));
  assert.deepEqual([p.taps.length, p.keys.length, p.warnings], [taps.length, keys.length, []]);
  p.taps.forEach((t, i) => { const n = Math.round(t.at * 30); assert.equal(p.frames[n], taps[i].hit); assert.ok(p.frames[n - 1] < taps[i].hit); });
  p.keys.forEach((t, i) => { const n = Math.round(t * 30); assert.ok(p.frames[n] >= keys[i].hit && p.frames[n - 1] < keys[i].hit, `${i}`); });
  assert.ok(taps.every((j) => p.frames.some((v) => v >= j.end)));
  // 続けて打つ文字は、録画での遅れによらず一定の間隔になる
  jobs.forEach((j, i) => { if (i && j.kind === 'key' && jobs[i - 1].kind === 'key') { const k = keys.indexOf(j); near(p.keys[k] - p.keys[k - 1], 0.12, 0.034, '間隔'); } });
}), runs(200)));
test('止まっている時間は詰め、変化のない操作は知らせる', () => {
  const still = Array(1200).fill(false), jobs = [{ kind: 'tap', step: 0, start: 2, target: 'a', then: null }, { kind: 'key', step: 1, char: 'あ', each: 0.1, start: 10, then: null }];
  const p = arrange(jobs, still); assert.ok(p.frames.length < 90); assert.deepEqual(p.warnings.map((w) => w.code), ['no_change', 'no_change']); assert.deepEqual(p.keys, []);
  const w = arrange([{ kind: 'wait', step: 0, start: 1, length: 2 }], still); assert.equal(w.frames.length, 60); // wait は書いた長さのまま
});
test('点滅するカーソルと小さなノイズは変化と数えず、小さな丸や文字が出たコマは見つける', { skip }, async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 12, max: 50 }), fc.array(fc.tuple(fc.integer({ min: 5, max: 190 }), fc.integer({ min: 60, max: 190 })), { minLength: 1, maxLength: 4 }), async (hit, dots) => {
    const path = join(dir, `n${hit}.mp4`), c = createCanvas(200, 200), x = c.getContext('2d'), enc = new Encoder(path, { width: 200, height: 200, fps: 60, crf: 1 });
    for (let n = 0; n < 60; n++) { x.fillStyle = '#ffffff'; x.fillRect(0, 0, 200, 200); x.fillStyle = '#2040c0'; if (n % 20 < 10) { x.fillRect(100, 20, 2, 22); x.fillStyle = '#c0c0c0'; for (const [a, b] of dots) x.fillRect(a, b, 1, 1); } x.fillStyle = '#000000'; if (n >= hit) x.fillRect(20, 20, 9, 9); await enc.add(c.data()); }
    await enc.finish(); const changed = await watch(path, await probe(path), 1);
    assert.deepEqual(changed.flatMap((v, i) => (v ? [i] : [])), [hit]);
  }), runs(8));
});
test('手順は Maestro の命令になり、文字は1字ずつに分かれる', () => {
  assert.deepEqual(target('購入 (3)'), { text: '購入 \\(3\\)' }); assert.deepEqual(target('/.*件/', '', 1), { text: '.*件', index: 1 });
  assert.deepEqual(target('id=a.b'), { id: 'a\\.b' }); assert.deepEqual(target('50%, 40%'), { point: '50%,40%' });
  fc.assert(fc.property(fc.array(fc.constantFrom('あ', '漢', 'が', 'か\u3099', '👩‍👩‍👧', 'A', '$', '{'), { minLength: 1, maxLength: 9 }), (chars) => {
    const { list, jobs } = commands([{ type: '名前', text: chars.join('') }]), typed = list.filter((c) => c.inputText);
    assert.equal(list.length, jobs.length); assert.equal(typed.length, chars.length); assert.equal(typed.map((c) => c.inputText.text).join(''), chars.join(''));
    assert.equal(new Set(list.map((c) => Object.values(c)[0].label)).size, list.length);
  }), runs(50));
});
test('誤った手順は、シミュレータを動かす前に知らせる', () => {
  const ok = { app: 'com.example.app', steps: [{ tap: 'a' }] }; checkApp(ok);
  for (const [o, want] of [[{ app: 'reminders' }, /Bundle ID/], [{ url: 'x' }, /"url"/], [{ steps: [] }, /steps/], [{ steps: [{ scroll: 100 }] }, /swipe/], [{ steps: [{ tap: 'a', in: 'b' }] }, /"in"/], [{ steps: [{ type: '' }] }, /text/], [{ steps: [{ swipe: 'north' }] }, /swipe/], [{ setup: [{ tap: '' }] }, /setup\[0\]/], [{ install: 'a.ipa' }, /\.app/], [{ steps: [{ tap: 'a', then: 'すぐ' }] }, /then/]]) assert.throws(() => checkApp({ ...ok, ...o }), want, JSON.stringify(o));
});

/** 代役: 決めた時刻に画面が変わる録画と、Maestro の記録を作る */
async function stage() {
  const bin = join(dir, 'bin'), raw = join(dir, 'fake.mp4'); mkdirSync(bin, { recursive: true });
  const c = createCanvas(300, 600), x = c.getContext('2d'), enc = new Encoder(raw, { width: 300, height: 600, fps: 30, crf: 8 });
  // 5.0秒で押し(反応は5.5秒)、7秒と9秒で1字ずつ(反応は0.5秒後)、カーソルは点滅し続ける
  for (let n = 0; n < 360; n++) { const t = n / 30; x.fillStyle = t < 5.5 ? '#ffffff' : '#d0e0ff'; x.fillRect(0, 0, 300, 600); x.fillStyle = '#000000'; if (t >= 7.5) x.fillRect(40, 100, 30, 40); if (t >= 9.5) x.fillRect(80, 100, 30, 40); if (n % 30 < 15) x.fillRect(140, 100, 3, 40); await enc.add(c.data()); }
  await enc.finish();
  const js = (name, body) => { const f = join(bin, name); writeFileSync(f, `#!${process.execPath}\n${body}`); chmodSync(f, 0o755); return f; };
  js('package.json', ''); writeFileSync(join(bin, 'package.json'), '{"type":"commonjs"}');
  js('xcrun', `const fs=require('fs'),a=process.argv.slice(3);fs.appendFileSync(${JSON.stringify(join(dir, 'calls'))},a.join(' ')+'\\n');
if(a[0]==='list')console.log(JSON.stringify({devices:{ios:[{udid:'U1',name:'sokyu-record',state:'Shutdown'},{udid:'U2',name:'mine',state:'Booted'}]}}));
if(a[0]==='getenv')console.log('1');
if(a[0]==='io'){console.error('Recording started');process.on('SIGINT',()=>{fs.copyFileSync(${JSON.stringify(raw)},a.at(-1));process.exit(0)});setInterval(()=>{},1000)}`);
  return js('maestro', `const fs=require('fs'),path=require('path'),a=process.argv.slice(2);if(a[0]==='--version'){console.log('2');process.exit(0)}
const list=JSON.parse(fs.readFileSync(a.at(-1),'utf8').split('---\\n')[1]),out=path.join(a[a.indexOf('--test-output-dir')+1],'t','flow');fs.mkdirSync(path.join(out,'logs'),{recursive:true});console.log('Flow');
setTimeout(()=>{const z=Date.now()-400,at=[0,4.8,6,6.2,7,9,11],bad=process.env.FAKE_FAIL?1:-1;const cs=list.map((c,i)=>({command:{x:Object.values(c)[0]},metadata:{status:i===bad?'FAILED':'COMPLETED',timestamp:z+at[i]*1000,duration:500}}));
fs.writeFileSync(path.join(out,'commands.json'),JSON.stringify(cs));const d=new Date(z+5000),p=(v,n=2)=>String(v).padStart(n,'0');fs.writeFileSync(path.join(out,'logs','maestro.log'),p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())+'.'+p(d.getMilliseconds(),3)+' [INFO] Try tapping at (150, 300), checking\\n');process.exit(bad<0?0:1)},400)`);
}
test('録画から、触れた時刻と文字の時刻がそろった動画ができ、効果音もそこに付く', { skip: skip || (process.platform === 'win32' && 'Windowsでは確かめない') }, async () => {
  const old = { ...process.env }; process.env.SOKYU_MAESTRO = await stage(); process.env.PATH = `${join(dir, 'bin')}:${process.env.PATH}`; process.env.SOKYU_IOS_TEST = '1';
  try {
    const f = join(dir, 'flow.json'), out = join(dir, 'app.mp4'); writeFileSync(f, JSON.stringify({ app: 'com.example.app', pointer: false, steps: [{ tap: '新規', sound: 'chime' }, { type: '', text: 'ab' }] }));
    const r = await record(f, { out }), info = await probe(out);
    assert.deepEqual([r.size, r.taps.length, r.keys.length, r.warnings, r.taps[0].x, r.taps[0].y], ['300x600', 1, 2, undefined, 0.5, 0.5]); near(r.keys[1] - r.keys[0], 0.12, 0.034, '間隔'); assert.ok(r.seconds < 5, `${r.seconds}`); near(info.duration, r.seconds, 0.05, '長さ');
    const clip = new Clip(out, info, { fps: 30, width: 300, height: 600, filters: '' }), at = async (t, d, x, y) => (await clip.at(Math.round(t * 30) + d)).getContext('2d').getImageData(x, y, 1, 1).data[0];
    for (const [t, x, y] of [[r.taps[0].at, 200, 400], [r.keys[0], 55, 120], [r.keys[1], 95, 120]]) assert.ok((await at(t, -1, x, y)) - (await at(t, 0, x, y)) > 30, `${t}秒の前後`);
    clip.close();
    const calls = readFileSync(join(dir, 'calls'), 'utf8'); assert.ok(/shutdown U1/.test(calls) && /status_bar U1 clear/.test(calls) && !/U2/.test(calls)); // ほかのシミュレータには触らない
    const v = join(dir, 'video.json'); writeFileSync(v, JSON.stringify({ format: '320x320', motion: 'nashi', background: '#203040', sfx: true, duration: '3s', layers: [{ name: 'app', video: 'app.mp4', height: 0.8 }] }));
    const [q] = (await makeVideo(v, { out: join(dir, 'v') + '/', at: [0] })).files; assert.deepEqual(q.sfx.map((c) => [c.sound, c.times ?? 1]), [['chime', 1], ['tick', 2]]); near(q.sfx[1].at, r.keys[0], 0.011, '音');
    process.env.FAKE_FAIL = '1'; const before = readFileSync(out); await assert.rejects(record(f, { out }), /steps\[0\]/); assert.ok(before.equals(readFileSync(out)));
    assert.ok(existsSync(join(dir, 'app.marks.json')));
  } finally { for (const k of ['SOKYU_MAESTRO', 'PATH', 'SOKYU_IOS_TEST', 'FAKE_FAIL']) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
});
