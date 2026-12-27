// Webアプリの操作を自動で行い、動画にする。iOSアプリ(app の指定)は ios.js で撮る。
// ページの時計を1コマ分ずつ進めては撮るので、機械の速さに関係なく、なめらかな動画になる
import { existsSync } from 'node:fs';
import { extname, basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { absFrom } from '../render.js';
import { readJson } from '../style.js';
import { easing, seconds } from './css.js';
import { Encoder, ready } from './ffmpeg.js';
import { ripple, saveMarks } from './marks.js';

const TOP = ['url', 'device', 'fps', 'steps', 'pointer', 'out', 'locale', 'color_scheme', '$comment'];
const STEPS = { wait: [], goto: [], tap: [], type: ['text', 'duration'], press: [], scroll: ['in', 'duration', 'easing'], waitFor: [], $comment: [] };
const DEVICE = { width: 390, height: 844, scale: 2.5, mobile: true };

function check(flow) {
  if (!flow || typeof flow !== 'object' || Array.isArray(flow)) throw new Error('flow.json は { } の形で書いてください');
  for (const k of Object.keys(flow)) if (!TOP.includes(k)) throw new Error(`"${k}" という項目はありません。使えるもの: ${TOP.slice(0, -1).join(', ')}`);
  if (typeof flow.url !== 'string') throw new Error('url に、開くページを指定してください');
  if (!Array.isArray(flow.steps) || !flow.steps.length) throw new Error('steps に、操作を1つ以上並べてください');
  flow.steps.forEach((s, i) => {
    const kind = Object.keys(STEPS).find((k) => s && Object.hasOwn(s, k));
    if (!kind) throw new Error(`steps[${i}] の操作が分かりません。使えるもの: ${Object.keys(STEPS).slice(0, -1).join(', ')}`);
    for (const k of Object.keys(s)) if (k !== kind && !STEPS[kind].includes(k) && k !== 'then') throw new Error(`steps[${i}] に "${k}" は使えません(${kind} で使えるもの: ${[...STEPS[kind], 'then'].join(', ')})`);
    if (kind === 'type' && typeof s.text !== 'string') throw new Error(`steps[${i}].text に、入力する文字を指定してください`);
  });
}

async function launch() {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); } catch { throw new Error('playwright-core がありません。sokyu のフォルダで npm ci を実行してください'); }
  const own = process.env.SOKYU_CHROME;
  try { return await chromium.launch(own ? { executablePath: own } : { channel: 'chrome' }); } catch (e) { throw new Error(`Chromeを起動できません。Google Chrome を入れるか、SOKYU_CHROME に場所を指定してください。サンドボックスの中では起動できないことがあるため、その場合は制限の外で実行してください: ${e.message.split('\n')[0]}`); }
}

/** CSS の動きと Web Animations を止め、こちらの時計で進める。ページの中で動く */
function advance(ms) {
  for (const a of document.getAnimations()) {
    if (!a.__sokyu) { a.__sokyu = true; a.__now = Number(a.currentTime ?? 0) || 0; a.pause(); }
    else if (a.playState !== 'paused') continue; // ページ側が動かし直したもの
    const end = a.effect?.getComputedTiming().endTime ?? Infinity;
    a.__now += ms * (a.playbackRate || 1);
    if (a.__now >= end) { try { a.finish(); } catch { a.currentTime = end; } } else a.currentTime = a.__now;
  }
}

export async function record(file, { out, log } = {}) {
  const flow = readJson(file), native = !!flow && Object.hasOwn(flow, 'app');
  if (native) (await import('./ios.js')).checkApp(flow); else check(flow);
  await ready();
  const base = resolve(file), target = resolve(out ?? (flow.out ? absFrom(base, flow.out) : `${basename(file, extname(file))}.mp4`));
  if (!['.mp4', '.mov'].includes(extname(target).toLowerCase())) throw new Error(`動画の書き出しは .mp4 か .mov です: ${target}`);
  const fps = flow.fps ?? 30;
  if (native && fps >= 1 && fps <= 60) return (await import('./ios.js')).recordApp(flow, { base, out: target, fps, log });
  const dev = { ...DEVICE, ...flow.device }, step = 1000 / fps, taps = [], keys = [];
  if (!(fps >= 1 && fps <= 60)) throw new Error('fps は 1〜60 の数で指定してください');
  const even = (v) => Math.round((v * dev.scale) / 2) * 2, W = even(dev.width), H = even(dev.height), canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const link = (u) => (/^[a-z]+:/i.test(u) ? u : existsSync(absFrom(base, u.split(/[?#]/)[0])) ? pathToFileURL(absFrom(base, u.split(/[?#]/)[0])).href + (/[?#].*$/.exec(u)?.[0] ?? '') : new URL(u, flow.url).href);
  const browser = await launch(), marks = [];
  let enc = null, n = 0;
  try {
    const context = await browser.newContext({ viewport: { width: dev.width, height: dev.height }, deviceScaleFactor: dev.scale, isMobile: dev.mobile, hasTouch: dev.mobile, locale: flow.locale ?? 'ja-JP', colorScheme: flow.color_scheme ?? 'light' });
    const page = await context.newPage(), problems = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => problems.push(e.message));
    await page.clock.install();
    await page.goto(link(flow.url), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 50));
    enc = new Encoder(target, { width: W, height: H, fps, crf: 14 }); // もう一度圧縮されるので、細かめに残す
    const shoot = async () => {
      await page.clock.runFor(Math.round((n + 1) * step) - Math.round(n * step));
      await page.evaluate(advance, step);
      const img = await loadImage(await page.screenshot({ type: 'jpeg', quality: 96, animations: 'allow', caret: 'hide' }));
      ctx.drawImage(img, 0, 0, W, H);
      if (flow.pointer !== false) for (const t of taps) ripple(ctx, t.x * dev.scale, t.y * dev.scale, (n - t.n) / fps / 0.55, dev.scale);
      await enc.add(canvas.data()); n++;
    };
    const hold = async (s) => { for (let i = 0, k = Math.round(s * fps); i < k; i++) await shoot(); };
    const place = async (sel) => {
      const el = page.locator(sel).first();
      try { await el.waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error(`"${sel}" が見つかりません`); }
      const box = await el.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (y < 0 || y > dev.height || x < 0 || x > dev.width) throw new Error(`"${sel}" が画面の外にあります。先に scroll してください`);
      return { x, y };
    };
    const touch = async (sel) => { const p = await place(sel); taps.push({ ...p, n }); marks.push({ at: +(n / fps).toFixed(2), x: +(p.x / dev.width).toFixed(3), y: +(p.y / dev.height).toFixed(3), target: sel }); await hold(0.1); if (dev.mobile) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y); };
    for (const [i, s] of flow.steps.entries()) {
      try {
        if (s.wait !== undefined) await hold(seconds(s.wait, 'wait'));
        else if (s.goto !== undefined) { await page.goto(link(s.goto), { waitUntil: 'load' }); await shoot(); }
        else if (s.tap !== undefined) await touch(s.tap);
        else if (s.press !== undefined) { await page.keyboard.press(s.press); await shoot(); }
        else if (s.waitFor !== undefined) { // 通信の待ち時間は動画に入れない
          for (let k = 0; ; k++) { if (await page.locator(s.waitFor).first().isVisible()) break; if (k > 300) throw new Error(`"${s.waitFor}" が出てきません`); await page.clock.runFor(16); await new Promise((r) => setTimeout(r, 34)); }
        } else if (s.type !== undefined) {
          await touch(s.type); await page.locator(s.type).first().focus();
          const chars = Array.from(s.text), each = seconds(s.duration ?? chars.length * 0.09, 'duration') / Math.max(1, chars.length), from = n;
          for (const [k, c] of chars.entries()) { await page.keyboard.insertText(c); keys.push(+(n / fps).toFixed(3)); while (n - from < Math.round((k + 1) * each * fps)) await shoot(); }
        } else if (s.scroll !== undefined) {
          const d = seconds(s.duration ?? 1, 'duration'), ease = easing(s.easing ?? 'cubic-bezier(0.4, 0, 0.2, 1)'), count = Math.max(1, Math.round(d * fps)), root = s.in ?? null;
          const [y0, y1] = await page.evaluate(([to, sel]) => {
            const box = sel ? document.querySelector(sel) : document.scrollingElement;
            if (!box) throw new Error(`"${sel}" が見つかりません`);
            box.style.scrollBehavior = 'auto'; box.style.scrollSnapType = 'none';
            const max = box.scrollHeight - box.clientHeight; let y = box.scrollTop + to;
            if (typeof to === 'string') { const el = document.querySelector(to); if (!el) throw new Error(`"${to}" が見つかりません`); y = box.scrollTop + el.getBoundingClientRect().top - (sel ? box.getBoundingClientRect().top : 0) - box.clientHeight * 0.2; }
            return [box.scrollTop, Math.max(0, Math.min(max, y))];
          }, [s.scroll, root]);
          for (let k = 1; k <= count; k++) { await page.evaluate(([y, sel]) => { (sel ? document.querySelector(sel) : document.scrollingElement).scrollTop = y; }, [y0 + (y1 - y0) * ease(k / count), root]); await shoot(); }
        }
        if (s.then !== undefined) await hold(seconds(s.then, 'then'));
      } catch (e) { throw new Error(`steps[${i}]: ${e.message.split('\n')[0]}`); }
    }
    if (!n) throw new Error('コマが1つもありません。wait などで長さを持たせてください');
    await enc.finish(); enc = null; saveMarks(target, { taps: marks, keys });
    return { ok: true, path: target, size: `${W}x${H}`, fps, seconds: +(n / fps).toFixed(2), taps: marks, keys, ...(problems.length ? { page_errors: [...new Set(problems)].slice(0, 5) } : {}) };
  } finally { enc?.abort(); await browser.close(); }
}
