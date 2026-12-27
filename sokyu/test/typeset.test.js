// 文字組み: どんな文・書体・大きさでも成り立つ性質を確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { registerFonts } from '../src/render.js';
import { Typesetter, parseMarkup } from '../src/typeset/index.js';
import { fc, runs, FONTS, METHODS, anyText, plainText, wide, join, real } from './support/gen.js';

registerFonts();
const ts = new Typesetter(createCanvas(10, 10).getContext('2d'));
const ruler = createCanvas(10, 10).getContext('2d');
const line = (t, o) => ts.layoutLine(parseMarkup(t), { font: FONTS[0], size: 100, ...o });
const column = (t, o) => ts.layoutColumn(parseMarkup(t), { font: FONTS[0], size: 100, ...o });
const text = (l) => l.glyphs.map((g) => g.t).join('');
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} / ${b}`);
const font = fc.constantFrom(...FONTS), kerning = fc.constantFrom(...METHODS);
const check = (n, ...a) => fc.assert(fc.property(...a), runs(n));

const NO_START = '、。・！？）」』】…ーっゃゅょッャュョ', NO_END = '（「『(';
const word = fc.constantFrom('ゆっくり', '休める', '週末を', 'あなたの', '大切な', 'きょう', 'コーヒー', 'チャイ', '本場', 'クロワッサン', '焼きたて', '春の', 'ちょっと', 'SALE', '2日間', 'だけの');
const mark = fc.constantFrom('', '', '', '、', '。', '！', '？', '！？', '・', '…');
const sentence = join(fc.tuple(word, mark).chain(([w, m]) => fc.constantFrom(w + m, w + m, `「${w}」${m}`, `${w}（${w.slice(0, 2)}）${m}`)), 1, 8);

test('改行しても文字は失われず、行頭と行末の禁則を守り、知らせない限り幅に収まる', () => {
  check(500, sentence, font, real(80, 700), fc.boolean(), (t, f, w, vertical) => {
    const r = ts.wrap(t, { font: f, size: 40, vertical }, w), rows = r.lines.map(text);
    assert.equal(rows.join(''), t);
    for (const l of rows.slice(1)) assert.ok(!NO_START.includes(l[0]), rows.join('|'));
    for (const l of rows.slice(0, -1)) assert.ok(!NO_END.includes(l.at(-1)), rows.join('|'));
    if (!r.broken) for (const l of r.lines) assert.ok(l.width <= w + 0.01, `${l.width} > ${w}`);
  });
});

test('指定した改行は必ず守り、空白を除いて文字を保つ', () => {
  check(200, fc.array(anyText(1, 16), { minLength: 1, maxLength: 4 }), real(60, 600), (paras, w) => {
    const lines = ts.wrap(paras.join('\n'), { font: FONTS[1], size: 40 }, w).lines.map(text), solid = (s) => s.replace(/\s/g, '');
    assert.ok(lines.length >= paras.length);
    let i = 0;
    for (const p of paras) { let got = ''; do got += solid(lines[i++]); while (got.length < solid(p).length); assert.equal(got, solid(p)); }
  });
});

test('強調の記法は、書いたとおりの文字と強調の範囲に戻る', () => {
  const piece = fc.tuple(join(fc.oneof(wide, fc.constantFrom('A', '7', '*')), 1, 5), fc.boolean());
  check(300, fc.array(piece, { minLength: 1, maxLength: 6 }), (parts) => {
    const src = parts.map(([t, em]) => { const e = t.replaceAll('*', '\\*'); return em ? `*${e}*` : e; }).join('');
    assert.deepEqual(parseMarkup(src), parts.flatMap(([t, em]) => Array.from(t, (c) => ({ c, em }))));
  });
});

test('対になる相手のない * は、文字として残る', () => {
  check(100, plainText(1, 6), plainText(1, 6), (a, b) => {
    assert.deepEqual(parseMarkup(`${a}*${b}`), Array.from(`${a}*${b}`, (c) => ({ c, em: false })));
    assert.equal(text(line(`${a} * ${b}`)), `${a} * ${b}`);
  });
});

test('異体字・結合文字・絵文字の組は、どこにあっても1文字として扱う', () => {
  const cluster = fc.constantFrom('葛\u{E0100}', 'カ\u3099', '👨‍👩‍👧', '🇯🇵', '家', 'の');
  check(60, fc.array(cluster, { minLength: 1, maxLength: 5 }), (cs) => {
    assert.deepEqual(line(cs.join(''), { font: FONTS[1] }).glyphs.map((g) => g.t), cs.map((c) => c.normalize('NFC')));
  });
});

test('字の並びは文字の大きさに比例する', () => {
  check(200, anyText(1, 10), font, kerning, fc.boolean(), real(0.3, 5), (t, f, k, v, s) => {
    const set = v ? column : line, o = { font: f, kerning: k };
    near(set(t, { ...o, size: 100 * s }).width, set(t, o).width * s, 0.05 * s);
  });
});

test('none は字の枠どおりに並べる', () => {
  check(100, plainText(1, 12), font, (t, f) => line(t, { font: f, kerning: 'none' }).glyphs.forEach((g, i) => near(g.x, i * 100, 1)));
});

test('詰める方法では字が重ならず、枠どおりより広がらない', () => {
  check(500, plainText(2, 10), font, fc.constantFrom('proportional', 'tsume', 'optical'), fc.boolean(), (t, f, k, v) => {
    const set = v ? column : line, l = set(t, { font: f, kerning: k }), solid = set(t, { font: f, kerning: 'none' }).glyphs, axis = v ? 'y' : 'x';
    l.glyphs.slice(1).forEach((g, i) => {
      const p = l.glyphs[i];
      // 書体の時点で枠からはみ出して触れている組は、それ以上詰めなければよい
      const free = solid[i + 1][axis] - solid[i][axis] + (g.m.lo - p.m.hi) * 100;
      assert.ok(g.x0 - p.x0 - p.w >= Math.min(free, 0) - 1.1, `${p.t}${g.t}`);
      // optical だけは、輪郭が近すぎる組を広げることがある
      if (k !== 'optical') assert.ok(g[axis] - p[axis] <= solid[i + 1][axis] - solid[i][axis] + 0.01, `${p.t}${g.t}`);
    });
  });
});

test('kerningAmount を上げるほど詰まる', () => {
  check(200, plainText(2, 8), font, fc.constantFrom('proportional', 'tsume', 'optical'), real(0, 1), real(0, 1), (t, f, k, a, b) => {
    const w = (kerningAmount) => line(t, { font: f, kerning: k, kerningAmount }).width;
    assert.ok(w(Math.max(a, b)) <= w(Math.min(a, b)) + 0.01);
  });
});

test('metrics の字間は、描画ライブラリが書体から求めた値と一致する', () => {
  check(200, wide, wide, font, (a, b, f) => {
    ruler.fontFeatureSettings = 'normal'; ruler.font = `100px "${f}"`;
    const g = line(a + b, { font: f, kerning: 'metrics' }).glyphs;
    near(g[1].x - g[0].x, ruler.measureText(a + b).width - ruler.measureText(b).width, 1.5);
  });
});

test('proportional の字間は、書体の詰め情報(palt)と一致し、枠どおりより広がるときは枠で止まる', () => {
  const measure = (t, feature) => { ruler.font = `100px "${FONTS[0]}"`; ruler.fontFeatureSettings = feature; return ruler.measureText(t); };
  const gap = (a, b, feature) => measure(a + b, feature).width - measure(b, feature).width - measure(a, feature).actualBoundingBoxRight - measure(b, feature).actualBoundingBoxLeft;
  check(400, wide, wide, (a, b) => {
    const [p, q] = line(a + b, { kerning: 'proportional' }).glyphs;
    near(q.x0 - p.x0 - p.w, Math.min(gap(a, b, '"palt"'), gap(a, b, 'normal')), 4, a + b);
  });
});

test('tracking は、すべての字間に同じ量を足す', () => {
  check(200, plainText(1, 10), font, kerning, real(-0.1, 0.3), (t, f, k, tracking) => near(line(t, { font: f, kerning: k, tracking }).width - line(t, { font: f, kerning: k }).width, (Array.from(t).length - 1) * tracking * 100, 0.1));
  check(60, fc.constantFrom('SALE', 'AVATAR', 'Coffee', 'To'), font, real(0.01, 0.3), (t, f, tracking) => near(line(t, { font: f, tracking }).width - line(t, { font: f }).width, (t.length - 1) * tracking * 100, 3));
});

test('pairs は選んだ組だけを動かし、後ろの字はそろって付いてくる', () => {
  check(300, plainText(2, 8), font, kerning, real(-0.2, 0.3), fc.nat(), (t, f, k, v, seed) => {
    const cs = Array.from(t), i = seed % (cs.length - 1), pair = cs[i] + cs[i + 1];
    const nth = cs.slice(0, i + 1).filter((c, j) => c + cs[j + 1] === pair).length;
    const a = line(t, { font: f, kerning: k }), b = line(t, { font: f, kerning: k, pairs: { [`${pair}#${nth}`]: v } });
    b.glyphs.forEach((g, j) => near(g.x - a.glyphs[j].x, j > i ? v * 100 : 0, 0.01));
  });
  near(line('SALE', { pairs: { AL: 0.2 } }).width - line('SALE').width, 20, 3); // 欧文は語を1文字ずつに分けるため、別に確かめる
});

test('nudge は選んだ字だけを動かし、ほかの字と行の幅を変えない', () => {
  check(200, plainText(1, 8), real(-0.3, 0.3), real(-0.3, 0.3), fc.nat(), (t, dx, dy, seed) => {
    const cs = Array.from(t), i = seed % cs.length, nth = cs.slice(0, i + 1).filter((c) => c === cs[i]).length;
    const a = line(t), b = line(t, { nudge: { [`${cs[i]}#${nth}`]: [dx, dy] } });
    assert.equal(b.width, a.width);
    assert.deepEqual(b.glyphs.map((g) => [g.x, g.dx, g.dy]), a.glyphs.map((g, j) => [g.x, j === i ? dx * 100 : 0, j === i ? dy * 100 : 0]));
  });
});

test('autospace は和文と欧文の境目だけを、指定した分だけ空ける', () => {
  check(200, plainText(1, 4), fc.constantFrom('A', '30', 'SALE'), plainText(1, 4), font, kerning, real(0, 0.5), (a, b, c, f, k, v) => {
    const w = (autospace) => line(a + b + c, { font: f, kerning: k, autospace }).width;
    near(w(v) - w(0), 2 * v * 100, 0.1);
  });
});

test('punctuation は、約物のない文を変えない', () => {
  check(100, plainText(1, 10), font, kerning, (t, f, k) => {
    const w = ['all', 'adjacent', 'none'].map((punctuation) => line(t, { font: f, kerning: k, punctuation }).width);
    assert.deepEqual(w, [w[0], w[0], w[0]]);
  });
});

test('句読点の後ろは、前より広く空く', () => {
  check(200, wide, fc.constantFrom('、', '。'), wide, font, (a, p, b, f) => {
    const [x, y, z] = line(a + p + b, { font: f }).glyphs;
    assert.ok(z.x0 - y.x0 - y.w > y.x0 - x.x0 - x.w + 8);
  });
});

test('行末の句読点の幅だけを hang として返す', () => {
  check(150, plainText(1, 8), fc.constantFrom('', '、', '。'), font, (t, p, f) => {
    const l = line(t + p, { font: f });
    if (p) near(l.width - l.hang, line(t, { font: f }).width, 0.01); else assert.equal(l.hang, 0);
  });
});

test('空白は、横組みでも縦組みでも、狭すぎず1字分より狭い', () => {
  check(150, plainText(1, 4), plainText(1, 4), font, fc.constantFrom(line, column), (a, b, f, set) => {
    const extra = set(`${a} ${b}`, { font: f }).width - set(a + b, { font: f }).width;
    assert.ok(extra > 5 && extra < 70, `${extra}`);
  });
});

test('kana は、かなだけの大きさを変える', () => {
  check(150, plainText(1, 10), real(0.5, 1.5), (t, kana) => {
    for (const g of line(t, { kana }).glyphs) near(g.size, /[ぁ-んァ-ヶー]/.test(g.t) ? 100 * kana : 100, 1e-6, g.t);
  });
});

test('ない方法や書き方の誤りは、使えるものを示して止める', () => {
  const name = fc.oneof(fc.string(), fc.constantFrom('palt', 'toString', 'constructor', '__proto__')).filter((s) => !METHODS.includes(s));
  check(200, name, (k) => assert.throws(() => line('あ', { kerning: k }), /tsume/));
  check(100, plainText(1, 5).filter((s) => Array.from(s).length !== 2), (k) => assert.throws(() => line('あ', { pairs: { [k]: 1 } }), /2文字/));
});

// 例で残す: 欧文の語中の引用符は、この字の扱いそのものが仕様で、一般化すると実装の写しになる
test('例: 欧文の引用符は語から離さない', () => {
  assert.deepEqual(line('Valentine’s').glyphs.map((g) => g.t), ['Valentine’s']);
});
