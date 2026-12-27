// 日本語の文字組み: 字間、文節での改行、縦組み、*強調* 記法。何を載せる文字かは知らない
import { loadDefaultJapaneseParser } from 'budoux';
import { measureGlyph } from './glyph.js';
import { pairAdvance, checkSpacing } from './spacing.js';
import { hasChar } from './coverage.js';
import { graphemes } from './chars.js';
const parser = loadDefaultJapaneseParser();

// 和文として1文字ずつ組む字。記号や絵文字も含む
const isWide = (c) => /^(?:[\u2010-\u2027\u203b\u2190-\u2bff\u3000-\u30ff\u3200-\u33ff\uff00-\uffef]|\p{Script=Han}|(?![\0-\u218f])\p{Extended_Pictographic}|\p{Regional_Indicator})/u.test(c);
// 欧文の語にも和文にも使う引用符・ハイフン。となりが欧文なら欧文として扱う
const isShared = (c) => /^[\u2010-\u2013\u2018-\u201f]$/.test(c);
const isLatin = (c) => !!c && /^[\p{Script=Latin}\p{N}]/u.test(c) && !isWide(c);
const NO_START = '、。,.・:;!?！？)）」』】〉》〕］ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々〜…％%';
const NO_END = '(（「『【〈《〔［';
const isKana = (c) => /[\u3041-\u309f\u30a1-\u30fa\u30fc]/.test(c);

/** "*強調*" を外し、文字ごとの強調フラグを返す。"\*"、前後が空白の *、対になる相手のない * は普通の * */
export function parseMarkup(src) {
  const chars = [];
  let em = false;
  const s = graphemes(String(src).replace(/\r\n?/g, '\n').normalize('NFC'));
  const stars = s.flatMap((c, i) => (c === '*' && s[i - 1] !== '\\' && !(s[i - 1] === ' ' && s[i + 1] === ' ') ? [i] : []));
  const marks = new Set(stars.length % 2 ? stars.slice(0, -1) : stars);
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '*') { chars.push({ c: '*', em }); i++; }
    else if (marks.has(i)) em = !em;
    else chars.push({ c: s[i], em });
  }
  return chars;
}

/** 文字の並びを描画単位(和文は1文字、欧文は語)にまとめる */
function units(chars) {
  const out = [];
  chars.forEach((x, i) => {
    const last = out[out.length - 1];
    const wide = isWide(x.c) && !(isShared(x.c) && (isLatin(chars[i - 1]?.c) || isLatin(chars[i + 1]?.c)));
    if (!wide && last && !last.wide && last.em === x.em) last.t += x.c;
    else out.push({ t: x.c, wide, em: x.em });
  });
  return out;
}

const TWIN = { '～': '〜', '〜': '～' }; // 見た目が同じで、書体によって片方しかない字
const flat = (v) => ({ near: null, far: null, lo: v, hi: 1 - v, advance: 1, blank: false });
const SPACE = (u) => ({ ...flat(0), advance: u.wide ? 1 : 0.33 * u.t.length, hi: u.wide ? 1 : 0.33 * u.t.length, blank: true });
const SQUARE = flat(0.12); // 縦中横: 数字の高さの分だけ場所を取る

export class Typesetter {
  constructor(ctx) { this.ctx = ctx; this.missing = new Set(); } // missing: 書体にない字

  /**
   * 1行を組む。spec: {font, size, tracking, kerning, kerningAmount, punctuation, autospace, pairs, nudge, kana, emScale, emFont}
   * 字間の項目は spacing.js、書き方は references/style.md を参照
   */
  layoutLine(chars, spec) { return this.set(chars, spec, false); }

  /** 縦組みの1行(列) */
  layoutColumn(chars, spec) {
    const l = this.set(chars, spec, true);
    return { ...l, height: l.width };
  }

  set(chars, spec, vertical) {
    checkSpacing(spec);
    const flush = spec.kerning !== 'none', track = spec.tracking ?? 0;
    const glyphs = [];
    const seen = new Map();
    // 同じ字(の組)が行の中で何度も出るときは、"くわ#2" で2つ目だけを選べる
    const pick = (table, k) => { if (!table) return undefined; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return table[`${k}#${n}`] ?? table[k]; };
    let pen = 0, prev = null;
    const list = units(chars).flatMap((u) => {
      const mode = !vertical ? 'line' : u.wide || !u.t.trim() ? 'up' : u.t.trim().length <= 2 ? 'tcy' : 'rot';
      // 字間を足す指定があるときは、欧文も1文字ずつ置く
      const split = !u.wide && mode !== 'tcy' && (track || spec.pairs || spec.nudge);
      return split ? graphemes(u.t).map((t) => ({ ...u, t, mode })) : [{ ...u, mode }];
    });
    for (const u of list) {
      const font = (u.em && spec.emFont) || spec.font;
      const size = spec.size * (u.em ? spec.emScale ?? 1 : 1) * (isKana(u.t) ? spec.kana ?? 1 : 1);
      const mode = u.mode;
      if (hasChar(font, u.t) === false && TWIN[u.t] && hasChar(font, TWIN[u.t])) u.t = TWIN[u.t];
      const m = mode === 'tcy' ? SQUARE : vertical && !u.t.trim() ? SPACE(u) : measureGlyph(u.t, font, mode === 'up');
      const g = { t: u.t, wide: u.wide, em: u.em, size, font: `${size}px "${font}"`, family: font, mode, m };
      for (const c of graphemes(u.t)) if (/[^\s\p{Cf}]/u.test(c) && !/\p{Extended_Pictographic}/u.test(c) && hasChar(font, c) === false) this.missing.add(c);
      if (m.blank && /[^\s\p{Cf}]/u.test(u.t)) this.missing.add(u.t);
      if (!prev) pen = flush ? (0.02 - m.lo) * size : 0; // 行頭は、墨の位置をそろえる
      else {
        pen += pairAdvance(prev, g, spec, vertical);
        pen += (pick(spec.pairs, graphemes(prev.t).at(-1) + graphemes(g.t)[0]) ?? 0) * spec.size;
        pen += track * spec.size;
      }
      if (vertical) g.y = pen; else g.x = pen;
      g.x0 = pen + (flush ? m.lo * size : 0);
      g.w = (flush ? m.hi - m.lo : m.advance) * size;
      [g.dx, g.dy] = (pick(spec.nudge, g.t) ?? [0, 0]).map((v) => v * spec.size);
      glyphs.push(g);
      prev = g;
    }
    if (!prev) return { glyphs, width: 0, hang: 0, size: spec.size };
    const width = prev.x0 + prev.w, before = glyphs.at(-2);
    // 行末の句読点は、中央や右にそろえるときに幅として数えない
    const hang = before && '、。'.includes(prev.t) ? width - (before.x0 + before.w) : 0;
    return { glyphs, width, hang, size: Math.max(spec.size, ...glyphs.map((g) => g.size)) };
  }

  lay(chars, spec) {
    if (!spec.vertical) return this.layoutLine(chars, spec);
    const c = this.layoutColumn(chars, spec);
    return { ...c, width: c.height };
  }

  /** 段落を maxWidth で文節改行する。行数が同じ範囲で行の長さをそろえる */
  wrap(src, spec, maxWidth) {
    const lines = [];
    let broken = false;
    for (const para of splitLines(parseMarkup(src))) {
      const full = this.lay(para, spec);
      if (full.width <= maxWidth) { lines.push(full); continue; }
      const phrases = phrasesOf(para);
      const greedy = (w) => {
        const rows = [[]];
        let hard = false;
        for (const p of phrases) {
          const cur = rows[rows.length - 1];
          if (this.lay([...cur, ...p], spec).width <= w || !cur.length) {
            if (!cur.length && this.lay(p, spec).width > w) {
              hard = true;
              for (const piece of this.hardBreak(p, spec, w)) {
                if (rows[rows.length - 1].length) rows.push([]);
                rows[rows.length - 1].push(...piece);
              }
            } else cur.push(...p);
          } else { rows.push([...p]); if (this.lay(p, spec).width > w) hard = true; }
        }
        return { rows, hard };
      };
      let best = greedy(maxWidth);
      if (best.hard) broken = true;
      else {
        let lo = full.width / best.rows.length, hi = maxWidth;
        for (let i = 0; i < 9; i++) {
          const mid = (lo + hi) / 2;
          const t = greedy(mid);
          if (!t.hard && t.rows.length === best.rows.length) { best = t; hi = mid; } else lo = mid;
        }
      }
      for (const r of best.rows) lines.push(this.lay(trimSpaces(r), spec));
    }
    return { lines, broken };
  }

  hardBreak(chars, spec, w) {
    const out = [[]];
    for (const c of chars) {
      const cur = out[out.length - 1];
      if (cur.length && this.lay([...cur, c], spec).width > w && !NO_START.includes(c.c)) {
        const carry = [];
        while (cur.length > 1 && NO_END.includes(cur[cur.length - 1].c)) carry.unshift(cur.pop());
        out.push([...carry, c]);
      } else cur.push(c);
    }
    return out;
  }
}

export function splitLines(chars) {
  const out = [[]];
  for (const x of chars) x.c === '\n' ? out.push([]) : out[out.length - 1].push(x);
  return out;
}
function trimSpaces(r) {
  let a = 0, b = r.length;
  while (a < b && /\s/.test(r[a].c)) a++;
  while (b > a && /\s/.test(r[b - 1].c)) b--;
  return r.slice(a, b);
}
function phrasesOf(chars) {
  const text = chars.map((x) => x.c).join('');
  const parts = parser.parse(text).flatMap((p) => p.split(/(?<=[\s\u3000])/));
  const starts = new Set();
  let n = 0;
  for (const p of parts) {
    // 行頭に置けない約物は前の語に付け、その後ろから次の語を始める
    const at = n + (/^[、。・！？!?)）」』】〉》〕］…]*/.exec(p)[0].length), next = text[at], prev = text[at - 1];
    // 「27日(日)」のような短いかっこは、前の語から離さない
    if (/\s$/.test(text.slice(0, n))) starts.add(n);
    else if (at < n + p.length && !/^[（(][^）)]{1,3}[）)]/.test(p) && !NO_START.includes(next) && !NO_END.includes(prev ?? ' ')) starts.add(at);
    n += p.length;
  }
  const out = [];
  n = 0;
  for (const x of chars) {
    if (starts.has(n) || !out.length) out.push([]);
    out[out.length - 1].push(x);
    n += x.c.length;
  }
  return out;
}

export function drawVerticalGlyph(ctx, g, cx, top, paint) {
  // cx: 列の中心, top: 列の上端
  ctx.save();
  ctx.font = g.font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const s = g.size;
  const y = top + g.y + g.dy;
  cx += g.dx;
  if (g.mode === 'rot') {
    ctx.translate(cx, y);
    ctx.rotate(Math.PI / 2);
    paint(g.t, 0, s * 0.36);
  } else if (g.mode === 'tcy') {
    const w = ctx.measureText(g.t).width;
    ctx.translate(cx, y + s * 0.86);
    if (w > s) ctx.scale(s / w, 1);
    paint(g.t, -w / 2, 0);
  } else {
    ctx.fontFeatureSettings = '"vert"'; // 縦書き用の字形(ー、。「」など)に切り替える
    paint(g.t, cx - s / 2, y + s * 0.88);
  }
  ctx.restore();
}
