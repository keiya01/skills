// CLI: 引数・ファイル・終了コードのつながり。1回ごとにプロセスを起動して遅く、入力も限られるため、
// 上書きの防止のほかは例で確かめる。値の読み取りや描画そのものは、ほかのファイルで性質として確かめている
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fc, runs } from './support/gen.js';

const bin = resolve('bin/sokyu.js'), dir = mkdtempSync(join(tmpdir(), 'sokyu-cli-'));
const env = { ...process.env, SOKYU_HOME: join(dir, 'home') };
const run = (...a) => JSON.parse(execFileSync('node', [bin, ...a], { cwd: dir, env, encoding: 'utf8' }));
const fail = (...a) => { const r = spawnSync('node', [bin, ...a], { cwd: dir, env, encoding: 'utf8' }); assert.equal(r.status, 1, r.stdout); return JSON.parse(r.stderr).error; };
const put = (name, o) => { const f = join(dir, name); writeFileSync(f, JSON.stringify(o)); return f; };
const bytes = (r) => r.files.map((f) => readFileSync(f.path).toString('base64'));

const c = createCanvas(600, 600), x = c.getContext('2d');
const g = x.createLinearGradient(0, 0, 0, 600); g.addColorStop(0, '#dfe8ee'); g.addColorStop(1, '#30404a');
x.fillStyle = g; x.fillRect(0, 0, 600, 600);
const photo = join(dir, 'photo.png'); writeFileSync(photo, c.toBuffer('image/png'));
x.clearRect(0, 0, 600, 600); x.fillStyle = '#123f30'; x.fillRect(150, 100, 300, 400);
const pack = join(dir, 'pack.png'); writeFileSync(pack, c.toBuffer('image/png'));

test('どの書き方で指しても、入力の画像を上書きしない', () => {
  mkdirSync(join(dir, 'sub')); symlinkSync(photo, join(dir, 'link.png')); linkSync(photo, join(dir, 'hard.png')); symlinkSync(dir, join(dir, 'sub', 'up'));
  const names = [photo, 'photo.png', './photo.png', 'sub/../photo.png', 'link.png', 'hard.png', 'sub/up/photo.png', ...(existsSync(join(dir, 'PHOTO.PNG')) ? ['PHOTO.PNG'] : [])];
  const name = fc.constantFrom(...names), before = readFileSync(photo);
  fc.assert(fc.property(name, name, fc.boolean(), (from, to, asLogo) => {
    assert.match(fail('render', ...(asLogo ? ['--image', pack, '--logo', from] : ['--image', from]), '--headline', 'あ', '-o', to), /上書き/);
    assert.deepEqual(readFileSync(photo), before);
  }), runs(10));
  copyFileSync(photo, join(dir, 'x-check.png'));
  assert.match(fail('cutout', 'x-check.png', '-o', 'x.png'), /上書き/); // 確認用の画像の書き出し先も調べる
  assert.match(fail('render', put('own.json', { image: pack, format: 'ogp', per_format: { ogp: { image: 'photo.png' } } }), '-o', photo), /上書き/);
  assert.deepEqual(readFileSync(photo), before);
});

test('書き出し先の名前から、形式・ファイル名・フォルダを決める', async () => {
  const head = { png: '89504e47', jpg: 'ffd8ffe0', webp: '52494646' };
  for (const [ext, magic] of Object.entries(head)) {
    const r = run('render', '--image', photo, '-s', 'tokka', '--headline', 'A\\n*B*', '--price', '初回 1,980円', '--was', '3,960円', '-f', 'rect', '-o', join(dir, `o.${ext}`));
    assert.equal(r.files[0].path, join(dir, `o.${ext}`));
    assert.equal(readFileSync(r.files[0].path).toString('hex', 0, 4), magic);
    const i = await loadImage(r.files[0].path); assert.equal(`${i.width}x${i.height}`, r.files[0].size);
  }
  mkdirSync(join(dir, 'proj', 'styles'), { recursive: true });
  put('proj/styles/mine.json', { extends: 'tokka', label: 'mine' });
  const j = put('proj/j.json', { image: photo, style: 'mine', headline: 'あ', format: 'rect' });
  assert.equal(run('render', j, '-o', join(dir, 'v1.2/')).files[0].path, join(dir, 'v1.2', 'j-rect.png'));
  assert.match(fail('render', j, '-o', 'a.gif'), /\.png/);
});

test('誤りは、終了コード1と理由で知らせる', () => {
  for (const [a, re] of [
    [['--image', 'none.jpg'], /見つかりません/], [['--image', photo, '-s', 'nope'], /shizuka/], [['--image', photo, '-f', 'big'], /format/],
    [['--image', pack.replace('pack', 'photo'), '-s', 'shuyaku', '--headline', '新作'], /切り抜/], [[put('bad.json', { image: 'photo.png', headlin: 'x' })], /headlin/],
    [[put('font.json', { image: photo, overrides: { text: { headline: { font: 'NoSuch' } } } })], /font/], [[put('size.json', { image: photo, overrides: { text: { headline: { size: null } } } })], /size/],
  ]) assert.match(fail('render', ...a, '-o', join(dir, 'err/')), re);
  for (const cmd of ['nope', 'toString', 'constructor']) assert.match(fail(cmd), /ありません/);
  assert.match(fail('cutout', pack, '--subject', '10,20,30,40'), /subject/);
});

test('どのサイズに誤りがあっても、何も書き出さず、そのサイズの名前を知らせる', () => {
  const sizes = ['feed', 'ogp', 'rect'], good = { image: photo, headline: '朝のパン', format: sizes }, to = join(dir, 'all/');
  const bad = { overrides: { text: { headline: { font: 'NoSuch' } } } };
  for (const name of sizes) {
    assert.match(fail('render', put('all.json', { ...good, per_format: { [name]: bad } }), '-o', to), new RegExp(`^${name}: .*font`));
    assert.ok(!existsSync(to));
  }
  // 前に書き出した画像も、失敗したときは元のまま残す
  const before = run('render', put('all.json', good), '-o', to), old = bytes(before);
  fail('render', put('all.json', { ...good, headline: '夜のパン', per_format: { rect: bad } }), '-o', to);
  assert.deepEqual(bytes(before), old);
});

test('per_format で変えたサイズだけが変わり、引数はそれより優先される', () => {
  const base = { image: photo, style: 'kippari', format: ['ogp', 'rect'], headline: '朝の\nパン' }, per = { ogp: { headline: '朝のパン' } };
  const [a, b] = [put('pf0.json', base), put('pf1.json', { ...base, per_format: per })], go = (f, ...o) => bytes(run('render', f, ...o, '-o', join(dir, 'pf/')));
  const [p, q] = [go(a), go(b)];
  assert.notEqual(q[0], p[0]); assert.equal(q[1], p[1]);
  assert.deepEqual(go(a, '--headline', '夜'), go(b, '--headline', '夜'));
});

test('作ったスタイルは元を引き継ぎ、別の場所からも使える', () => {
  const { path } = run('new-style', 'mine', '--from', 'tokka'), s = JSON.parse(readFileSync(path, 'utf8'));
  s.colors.accent = '#0055AA'; writeFileSync(path, JSON.stringify(s));
  const full = run('styles', 'mine');
  assert.equal(full.colors.accent, '#0055AA'); assert.ok(full.layouts.tall);
  assert.match(fail('new-style', 'mine'), /すでに/);
  put('brand.json', { extends: 'tokka', label: 'b' });
  run('new-style', 'from-file', '--from', 'brand.json');
  assert.equal(JSON.parse(execFileSync('node', [bin, 'styles', 'from-file'], { cwd: tmpdir(), env, encoding: 'utf8' })).label, 'from-file');
});

test('mask は job.json の場所から探し、cutout は写真と同じ大きさの透明PNGを書き出す', async () => {
  mkdirSync(join(dir, 'm', 'sub'), { recursive: true }); copyFileSync(pack, join(dir, 'm', 'sub', 'm.png'));
  const f = put('m/a.json', { image: photo, style: 'shuyaku', headline: 'あ', format: 'rect', overrides: { photo: { cutout: { mask: 'sub/m.png' } } } });
  assert.equal(run('render', f, '-o', join(dir, 'm/')).photo.cutout.quality, 'mask');
  const r = run('cutout', pack, '--subject', '0.25,0.16,0.5,0.67', '-o', 'cut.png'), i = await loadImage(r.path);
  assert.equal(`${i.width}x${i.height}`, '600x600'); assert.ok(existsSync(r.check));
});

test('スキルのリンクを作り、別の内容があれば触らない', () => {
  const d = join(dir, 'skills'), other = join(dir, 'other');
  assert.equal(run('install-skill', '--dir', d).installed[0].status, 'linked');
  assert.equal(run('install-skill', '--dir', d).installed[0].status, 'already_installed');
  assert.ok(existsSync(join(d, 'sokyu', 'SKILL.md')));
  mkdirSync(join(other, 'sokyu'), { recursive: true });
  assert.match(fail('install-skill', '--dir', other), /中止/);
});

test('colors は、スタイルの色の名前も受け取り、一覧の画像を書き出す', () => {
  const r = run('colors', '#F28C28', '--on', 'paper', '-s', 'kippari', '-o', 'c.png');
  assert.ok(r.recommended[0]['4.5'].contrast['#ffffff'] >= 4.5);
  assert.ok(existsSync(r.path));
  assert.match(fail('colors', 'orange'), /#RRGGBB/);
  assert.match(fail('colors'), /色を1つ/);
  assert.match(fail('colors', '#F28C28', '--min', 'x'), /--min/);
});
