// job.json とスタイルJSONの確認。書き間違いや型の違いを、描く前に理由つきで止める
import { GlobalFonts } from '@napi-rs/canvas';
import { parse } from './color.js';
import { METHODS, TRIMS } from './typeset/spacing.js';

export const TEXT_KEYS = ['eyebrow', 'headline', 'sub', 'note', 'brand'];
export const CONTENT_KEYS = [...TEXT_KEYS, 'price', 'cta', 'points', 'badge', 'logo'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (a = -Infinity, b = Infinity) => ({ ok: (v) => Number.isFinite(v) && v >= a && v <= b, say: a === -Infinity ? '数' : b === Infinity ? `${a}以上の数` : `${a}〜${b} の数` });
const list = (n) => ({ ok: (v) => Array.isArray(v) && v.length === n && v.every(Number.isFinite), say: `${n}つの数の配列` });
const one = (...a) => ({ ok: (v) => a.includes(v), say: a.map((v) => JSON.stringify(v)).join(' / ') });
const text = { ok: (v) => typeof v === 'string' || Number.isFinite(v), say: '文字' };
const str = { ok: (v) => typeof v === 'string' && v !== '', say: '文字' };
const bool = one(true, false);
const obj = { ok: isObj, say: '{ } の形' };
const arr = { ok: Array.isArray, say: '配列' };
const any = { ok: () => true };
const color = { ok: (v, c) => typeof v === 'string' && (v === 'auto' || (!!c && Object.hasOwn(c, v)) || /^#[0-9a-f]{6}$/i.test(v)), say: 'colors にある名前か #RRGGBB' };
const font = { ok: (v) => typeof v === 'string' && GlobalFonts.has(v), say: 'sokyu fonts にある書体の名前' };

/** 項目名と値を表と照らす。値が null の項目は「指定なし」とみなす */
function fields(o, table, where, colors) {
  if (!isObj(o)) throw new Error(`${where} は { } の形で指定してください`);
  for (const [k, v] of Object.entries(o)) {
    if (k === '$comment') continue;
    const name = where ? `${where}.${k}` : k;
    if (!Object.hasOwn(table, k)) throw new Error(`"${name}" という項目はありません。使えるもの: ${Object.keys(table).join(', ')}`);
    const rule = table[k];
    if (v === null || v === undefined) continue;
    if (rule.ok) { if (!rule.ok(v, colors)) throw new Error(`${name} は ${rule.say} で指定してください: ${JSON.stringify(v)}`); }
    else fields(v, rule, name, colors);
  }
}

// ---------- job
const PRICE = { label: text, was: text, value: text, unit: text, note: text };
const SHADOW = { color, opacity: num(0, 1), blur: num(0), x: num(), y: num() };
const PRODUCT = { at: list(2), height: num(0.01, 5), rotate: num(), shadow: { ok: (v) => isObj(v) || Array.isArray(v), say: '{ } か、その配列' } };
const obj4 = () => ({ ok: (v) => list(4).ok(v) && v.every((n) => n >= 0 && n <= 1) && v[2] > 0 && v[3] > 0, say: '[x, y, 幅, 高さ](0〜1)' });
const JOB = {
  ...Object.fromEntries(TEXT_KEYS.map((k) => [k, text])), price: obj, cta: text, points: { ok: (v) => Array.isArray(v) && v.every(text.ok), say: '文字の配列' }, badge: text, logo: str,
  image: str, style: str, format: { ok: (v) => (Array.isArray(v) ? v.length > 0 && v.every(str.ok) : str.ok(v)), say: 'サイズの名前か、その配列' },
  focus: { ok: (v) => list(2).ok(v) && v.every((n) => n >= 0 && n <= 1), say: '0〜1 の2つの数(例: 0.5,0.4)' }, zoom: num(1, 5), flip: one(true, false, 'auto'),
  subject: obj4(), photo: obj, product: obj, behind: bool, overrides: obj, quality: num(1, 100), out: str,
};

/** 文字で書かれた価格を、ラベル・数字・単位に分ける */
function readPrice(src) {
  const s = String(src).trim();
  const m = /^(.*?)([¥￥$€£]?)(\d[\d,.]*)\s*([^\d]*)$/su.exec(s);
  if (!m) return { value: s, unit: '' };
  if (/円|[¥￥$€£]\s*\d|\d\s*(?:[-=]?>|[→⇒➡〜～~])\s*$/u.test(m[1])) throw new Error('price に金額が2つあります。job.json で {"was": "1,400円", "value": "980"} のように分けてください');
  return { ...(m[1].trim() && { label: m[1].trim() }), value: m[2] + m[3], unit: m[4].trim() || (m[2] ? '' : '円') };
}

/** サイズごとの差分を重ねる。null は「指定なし」の印なので、そのまま残す */
const overlay = (a, b) => (isObj(a) && isObj(b) ? { ...a, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, overlay(a[k], v)])) } : b);
const FIXED = ['format', 'style', 'quality', 'out', 'per_format'];

/** per_format のうち、このサイズの分を重ねた job を返す */
export function jobFor(src, format) {
  const { per_format: per, ...job } = src;
  const own = per?.[format];
  // 価格を文字で書いたときは、項目に分けてから重ねる
  if (own && isObj(own.price) && text.ok(job.price)) job.price = readPrice(job.price);
  return own ? overlay(job, own) : job;
}

/** per_format の形を確かめる。中身は、重ねたあとに job として確かめる */
export function checkPerFormat(per, isFormat) {
  if (per === undefined || per === null) return;
  if (!isObj(per)) throw new Error('per_format は {"ogp": {...}} の形で指定してください');
  for (const [name, o] of Object.entries(per)) {
    isFormat(name);
    if (!isObj(o)) throw new Error(`per_format.${name} は { } の形で指定してください`);
    for (const k of FIXED) if (Object.hasOwn(o, k)) throw new Error(`per_format.${name} の中では ${k} を変えられません`);
  }
}

/** 書き方の違いをそろえ、確認して返す。元の job は変えない */
export function readJob(src) {
  if (!isObj(src)) throw new Error('job.json は { } の形で書いてください');
  const job = Object.fromEntries(Object.entries(src).filter(([k, v]) => v !== null && v !== '' && k !== '$comment'));
  const flag = { true: true, false: false };
  for (const k of ['flip', 'behind']) if (Object.hasOwn(flag, job[k])) job[k] = flag[job[k]];
  for (const k of ['zoom', 'quality']) if (typeof job[k] === 'string') job[k] = Number(job[k]);
  if (typeof job.points === 'string') job.points = job.points.split(',').map((s) => s.trim()).filter(Boolean);
  if (text.ok(job.price)) job.price = readPrice(job.price);
  fields(job, JOB, '');
  if (!job.image) throw new Error('image(下地の写真)を指定してください');
  if (job.price) {
    fields(job.price, PRICE, 'price');
    const { value, unit } = job.price;
    if (value === undefined || value === null || value === '') throw new Error('price には value が必要です');
    if (unit === undefined || unit === null) { const { label, ...r } = readPrice(value); job.price = { ...job.price, ...r, ...(label && !job.price.label && { label }) }; }
    job.price.value = String(job.price.value);
  }
  // ボタンと特長は1行で置く。空白だけのものは、書かないのと同じ
  const flatten = (t) => String(t).replace(/\s*\n\s*/g, (_, i, all) => (/[\x21-\x7e]/.test(all[i - 1] ?? '') ? ' ' : ''));
  if (job.cta !== undefined) { job.cta = flatten(job.cta); if (!job.cta.trim()) delete job.cta; }
  if (job.points) { job.points = job.points.map(flatten).filter((s) => s.trim()); if (!job.points.length) delete job.points; }
  if (job.product) checkProduct(job.product, 'product');
  checkCutout(job.photo?.cutout);
  if (job.subject && !job.focus) job.focus = [job.subject[0] + job.subject[2] / 2, job.subject[1] + job.subject[3] / 2].map((v) => Math.min(1, v));
  return job;
}

export function checkCutout(c) {
  if (!c) return;
  const nums = (a, lens) => Array.isArray(a) && lens.includes(a.length) && a.every((n) => typeof n === 'number' && n >= 0 && n <= 1);
  if (c.subject && !(nums(c.subject, [4]) && c.subject[2] > 0 && c.subject[3] > 0)) throw new Error('subject は [x, y, 幅, 高さ] を 0〜1 で指定してください');
  for (const k of ['keep', 'drop']) if (c[k] && !(Array.isArray(c[k]) && c[k].every((p) => nums(p, [2, 3])))) throw new Error(`${k} は [[x, y, 半径], ...] を 0〜1 で指定してください`);
}

function checkProduct(p, where, colors) {
  fields(p, PRODUCT, where);
  if (colors) for (const s of [].concat(p.shadow ?? [])) fields(s, SHADOW, `${where}.shadow`, colors);
}

// ---------- スタイル
const SPACING = { kerning: one(...Object.keys(METHODS)), kerningAmount: num(0, 1), punctuation: one(...TRIMS), autospace: num(), tracking: num(), pairs: obj, nudge: obj };
const BAND = { color, padX: num(0), padY: num(0), skew: num(), gap: num(), radius: num(0) };
const EMPHASIS = { color, scale: num(0.1, 5), marker: { color, height: num(0, 2) } };
const TEXT = {
  ...SPACING, font, size: num(1), color, lineHeight: num(0.1), align: one('left', 'center', 'right'), maxLines: num(1), kana: num(0.1, 2),
  vertical: bool, stagger: num(), band: BAND, stroke: { color, width: num(0) }, emphasis: { ...EMPHASIS, onLight: EMPHASIS },
};
const EXTRA = {
  price: { subColor: color, unitFont: font },
  cta: { shape: one('pill', 'rect', 'underline'), bg: color, arrow: bool, padX: num(0), padY: num(0), radius: num(0) },
  points: { bg: color, border: color, check: color, stack: bool, radius: num(0) },
};
const texts = Object.fromEntries([...TEXT_KEYS, 'price', 'cta', 'points'].map((k) => [k, { ...TEXT, ...EXTRA[k] }]));
const BADGE = { ...SPACING, font, shape: one('circle', 'burst', 'square'), bg: color, color, ring: color, size: num(1), rotate: num(), points: num(3), emphasisScale: num(0.1, 5), emphasisFont: font, at: list(2), shrink: num(0.1, 3) };
const SHAPE = { type: one('rect', 'arc', 'slant', 'gradient', 'frame', 'circle', 'dots'), rect: list(4), at: list(2), size: num(0), gap: num(1), color, opacity: num(0, 1), radius: num(0), depth: num(), edge: one('top', 'bottom'), both: bool, dir: one('up', 'down', 'left', 'right'), width: num(0), with: { ok: (v) => Array.isArray(v) && v.every((k) => CONTENT_KEYS.includes(k)), say: `${CONTENT_KEYS.join(', ')} の配列` } };
const side = one('top', 'bottom', 'left', 'right');
const STACK = { gap: num(0), align: one('left', 'center', 'right'), valign: one('top', 'middle', 'bottom'), justify: one('between') };
const GROUP = { ...STACK, rect: list(4), items: arr, rotate: num(), scrim: side, tone: one('dark', 'light'), layer: one('back'), box: { color, pad: num(0), radius: num(0), fill: one('rect') } };
const LAYOUT = { mirror: bool, photo: { rect: list(4), subjectAt: list(2), radius: num(0) }, product: obj, shapes: arr, groups: arr, badge: BADGE, text: texts };
const STYLE = { extends: str, label: text, description: text, use_for: text, needs: text, path: str, colors: obj, photo: obj, text: texts, badge: BADGE, logo: { width: num(1), height: num(1) }, motion: any, layouts: obj };

function checkItems(items, where) {
  if (!Array.isArray(items)) throw new Error(`${where} は配列で指定してください`);
  for (const i of items) {
    if (typeof i === 'string') { if (!CONTENT_KEYS.includes(i) || i === 'badge') throw new Error(`${where} に "${i}" という要素はありません`); continue; }
    fields(i, { ...STACK, row: arr, col: arr }, where);
    checkItems(i.row ?? i.col, where);
  }
}

/** 書体の登録が済んでから呼ぶ */
export function checkStyle(s) {
  for (const k of ['ink', 'paper']) if (!s.colors[k]) throw new Error(`colors に ${k} が必要です`);
  for (const v of Object.values(s.colors)) parse(v);
  fields(s, STYLE, '', s.colors);
  for (const [k, t] of Object.entries(s.text)) if (!t?.font || !t.size) throw new Error(`text.${k} には font と size が必要です`);
  for (const [name, l] of Object.entries(s.layouts)) {
    const at = `layouts.${name}`;
    if (!['tall', 'square', 'story', 'reel', 'wide'].includes(name)) throw new Error(`${at} という配置はありません(tall / square / story / reel / wide)`);
    fields(l, LAYOUT, at, s.colors);
    if (l.product) {
      checkProduct(l.product, `${at}.product`, s.colors);
      if (!l.product.at || !l.product.height) throw new Error(`${at}.product には at と height が必要です`);
    }
    for (const x of l.shapes ?? []) fields(x, SHAPE, `${at}.shapes`, s.colors);
    if (!l.groups) throw new Error(`${at} に groups が必要です`);
    for (const g of l.groups) {
      fields(g, GROUP, `${at}.groups`, s.colors);
      if (!g.rect) throw new Error(`${at}.groups に rect が必要です`);
      checkItems(g.items, `${at}.groups.items`);
    }
  }
}
