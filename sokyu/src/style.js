import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const USER_DIR = process.env.SOKYU_HOME || join(homedir(), '.sokyu');
// 先に見つかったものを使う: job.json の場所 → 作業フォルダ → ユーザー → 同梱
export const styleDirs = (base) => [...(base ? [join(base, 'styles')] : []), resolve('styles'), join(USER_DIR, 'styles'), join(ROOT, 'styles')];

export function readJson(path) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch { throw new Error(`ファイルを読めません: ${path}`); }
  try { return JSON.parse(raw); } catch (e) { throw new Error(`JSONの書き方に誤りがあります: ${path}: ${e.message}`); }
}

/** b を a に重ねる。null は、元の値を取り除く */
export function merge(a, b) {
  if (b === undefined) return a;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const o = { ...a };
    for (const k of Object.keys(b)) if (b[k] === null) delete o[k]; else o[k] = merge(a[k], b[k]);
    return o;
  }
  return b;
}

function locate(name, base) {
  if (name.endsWith('.json')) {
    const p = isAbsolute(name) ? name : [resolve(base ?? '.', name), resolve(name)].find((f) => existsSync(f)) ?? resolve(base ?? '.', name);
    if (!existsSync(p)) throw new Error(`スタイルが見つかりません: ${p}`);
    return p;
  }
  for (const d of styleDirs(base)) {
    const p = join(d, `${name}.json`);
    if (existsSync(p)) return p;
  }
  throw new Error(`スタイル "${name}" はありません。使えるもの: ${listStyles().map((s) => s.name).join(' / ')}`);
}

/** base: 相対パスと styles/ を探す起点。省略すると作業フォルダ */
export function loadStyle(name, base, seen = []) {
  const path = locate(name, base);
  if (seen.includes(path)) {
    // 同名の同梱スタイルを上書き拡張している場合は、同梱側を読む
    const bundled = join(ROOT, 'styles', `${name}.json`);
    if (seen.includes(bundled) || !existsSync(bundled)) throw new Error(`extends が循環しています: ${name}`);
    return loadFrom(bundled, base, [...seen, bundled]);
  }
  return loadFrom(path, base, [...seen, path]);
}
function loadFrom(path, base, seen) {
  const s = readJson(path);
  const cut = s.photo?.cutout;
  if (typeof cut?.mask === 'string') cut.mask = resolve(dirname(path), cut.mask);
  const out = s.extends ? merge(loadStyle(s.extends, s.extends.endsWith('.json') ? dirname(path) : base, seen), s) : s;
  for (const k of ['colors', 'text', 'layouts']) if (!out[k]) throw new Error(`スタイルに ${k} がありません: ${path}`);
  return { ...out, path };
}

export function listStyles() {
  const m = new Map();
  for (const d of styleDirs()) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter((f) => f.endsWith('.json')).sort()) {
      const name = f.slice(0, -5);
      if (m.has(name)) continue;
      try {
        const s = readJson(join(d, f));
        if (!s.layouts && !s.extends) continue;
        m.set(name, { name, label: s.label, description: s.description, use_for: s.use_for, needs: s.needs, path: join(d, f) });
      } catch { /* 壊れたファイルは一覧に出さない */ }
    }
  }
  return [...m.values()];
}
