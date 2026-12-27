// 効果音: 鳴る時刻が動きの指定と合うかを、書き出した音からも確かめる
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fc, runs } from './support/gen.js';
import { pack } from './support/draw.js';
import { decode, probe } from '../src/video/ffmpeg.js';
import { makeVideo } from '../src/video/index.js';
import { mergeSfx, mixSfx, sounds } from '../src/video/sfx.js';

const skip = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg がありません' : false, dir = mkdtempSync(join(tmpdir(), 'sokyu-sfx-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let count = 0;
const make = (o, more) => { const f = join(dir, `v${count++}.json`); writeFileSync(f, JSON.stringify({ format: '320x320', motion: 'nashi', background: '#203040', ...o })); return makeVideo(f, { out: join(dir, `o${count}`) + '/', ...more }); };
const cues = async (o) => (await make(o, { at: [0] })).files[0].sfx ?? [];
const beep = join(dir, 'beep.wav');
if (!skip) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=1000:d=0.1', beep]);
/** 静けさのあとで音が鳴り始める時刻 */
const onsets = (d) => { const list = []; let quiet = 1e9; for (let i = 0; i < d.length / 2; i++) { if (Math.abs(d[2 * i]) + Math.abs(d[2 * i + 1]) > 0.05) { if (quiet > 4000) list.push(i / 48000); quiet = 0; } else quiet++; } return list; };

test('指定した時刻に鳴る音は、書き出した動画の同じ時刻で鳴る', { skip }, async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 5, max: 9 }), fc.integer({ min: 0, max: 5 }), async (a, b, c) => {
    const at = [a / 10, a / 10 + b / 20 + 0.2], o = await make({ scenes: [{ duration: '1.5s', sfx: { video: at.map((t) => ({ sound: beep, at: t })), photo: at.map((t) => ({ sound: beep, at: t })) } }, { background: '#a04020', duration: '1s', sfx: { photo: { sound: beep, at: c / 10 } }, transition: 'none' }] });
    const f = o.files[0], found = onsets(await decode(f.path, { rate: 48000, seconds: 10 })), want = [...at, 1.5 + c / 10];
    assert.equal(found.length, want.length, `${found} ≠ ${want}`);
    want.forEach((t, i) => assert.ok(Math.abs(found[i] - t) < 0.01, `${found[i]} ≠ ${t}`));
    assert.ok(Math.abs((await probe(f.path)).duration - 2.5) < 0.05);
  }), runs(5));
});
test('おまかせの音は、動きの始まりと着地に合い、動きを遅らせると同じだけ遅れる', { skip }, async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 4, max: 10 }), fc.constantFrom('from-bottom', 'from-left', 'from-top'), async (d, len, name) => {
    const list = await cues({ duration: '3s', sfx: true, layers: [{ name: 'a', image: pack, width: 0.3, animate: `${name} ${len * 100}ms linear ${d * 100}ms` }] });
    assert.deepEqual(list.map((q) => q.sound), ['rise', 'drop']);
    assert.ok(Math.abs(list[0].at - d / 10) < 0.011);
    assert.ok(list[1].at > (d + len * 0.9) / 10 && list[1].at <= (d + len) / 10 + 0.011, `${list[1].at}`); // 等速なので、着くのは終わりの直前
  }), runs(8));
});
test('1字ずつ出る文字は字数だけ鳴り、静かに現れるだけの動きは鳴らない', { skip }, async () => {
  const text = (animation, split, sfx = true) => cues({ duration: '3s', headline: 'あいうえお', animate: { headline: { animation, split, stagger: '100ms' } }, sfx });
  assert.deepEqual(await text('jump 300ms ease-out 200ms', 'chars'), [{ at: 0.2, target: 'headline', sound: 'pluck', times: 5 }]);
  assert.deepEqual(await text('fade-in 300ms ease-out 200ms', 'chars'), [{ at: 0.2, target: 'headline', sound: 'tick', times: 5 }]);
  assert.deepEqual(await text('fade-up 300ms ease-out', 'lines'), []);
  assert.deepEqual(await text('pulse 300ms infinite'), []);
  assert.equal((await text('stamp 500ms ease-out'))[0].sound, 'thud');
  assert.deepEqual(await text('jump 300ms', 'chars', { headline: 'none' }), []);
  assert.deepEqual(await text('jump 300ms', 'chars', { text: 'none' }), []);
  assert.deepEqual(await text('fade-up 300ms ease-out 400ms', undefined, { headline: 'glass' }), [{ at: 0.4, target: 'headline', sound: 'glass' }]);
});
test('sfx を書かなければ音は付かず、場面ごとに止められる', { skip }, async () => {
  const scenes = (sfx) => [{ duration: '1s' }, { background: '#a04020', duration: '1s', transition: 'push-left 400ms', ...(sfx !== undefined && { sfx }) }];
  const o = await make({ scenes: scenes() }); assert.equal(o.files[0].sound, false); assert.equal((await probe(o.files[0].path)).audio, false);
  assert.deepEqual(await cues({ sfx: true, scenes: scenes() }), [{ at: 0.6, target: 'transition', sound: 'slide' }]);
  assert.deepEqual(await cues({ sfx: true, scenes: scenes(false) }), []);
  assert.deepEqual(await cues({ sfx: true, scenes: scenes({ transition: 'none' }) }), []);
  assert.deepEqual(await cues({ scenes: scenes(true) }), [{ at: 0.6, target: 'transition', sound: 'slide' }]);
  assert.deepEqual(mergeSfx({ volume: 0.5, sub: 'glass' }, { sub: 'none' }), { volume: 0.5, sub: 'none' });
});
test('誤った指定は、動画を作る前に理由を知らせる', { skip }, async () => {
  for (const [sfx, want] of [['yes', /true \/ false/], [{ headlin: 'drop' }, /"headlin"/], [{ headline: 'dorp' }, /"dorp" はありません/], [{ headline: { sound: 'drop', when: 1 } }, /"when"/], [{ photo: { sound: 'drop', at: '9s' } }, /場面の長さ/], [{ volume: 9 }, /volume/], [{ photo: 'none.wav' }, /見つかりません/], [{ photo: { sound: 'drop', pitch: 99 } }, /pitch/]]) await assert.rejects(make({ duration: '1s', sfx }, { at: [0] }), want, JSON.stringify(sfx));
});
test('同梱の音はすべて鳴り、大きさが同じで、いくつ重ねても長さは動画と同じ', { skip }, async () => {
  assert.ok(existsSync(join(sounds()[0].path, '..', 'LICENSE.txt')));
  for (const s of sounds()) {
    const cue = (volume) => [{ at: 0.2, target: 'x', sound: { ...s, gain: 0 }, fill: 0, volume, pitch: 0, pan: 0 }], path = join(dir, 'mix.wav');
    await mixSfx(cue(1), 3, path); const d = await decode(path, { rate: 48000, seconds: 10 }); assert.equal(d.length, 3 * 48000 * 2);
    const peak = d.reduce((m, v) => Math.max(m, Math.abs(v)), 0); assert.ok(peak > 0.1 && peak <= 0.71, `${s.name}: ${peak}`);
    assert.ok(d.subarray(0, 0.2 * 96000).every((v) => v === 0), s.name);
    const first = readFileSync(path); await mixSfx(cue(1), 3, path); assert.ok(first.equals(readFileSync(path)), s.name);
  }
});
