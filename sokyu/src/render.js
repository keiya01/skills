import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ROOT, USER_DIR, merge } from './style.js';
import { pickLayout } from './formats.js';
import { rgba, parse, lum, ratio } from './color.js';
import { Typesetter, drawVerticalGlyph, parseMarkup, splitLines } from './typeset/index.js';
import { loadPhoto, cropWindow, analyse } from './photo.js';
import { preparePhoto } from './adjust.js';
import { checkPhoto, needsRetouch, retouch } from './retouch.js';
import { CONTENT_KEYS, TEXT_KEYS, checkStyle } from './check.js';
import { shades } from './shades.js';
import { addFontFile } from './typeset/coverage.js';

const HIDE = 0.1; // 被写体のうち、これより多く色の面やバッジに隠れたら知らせる
const TOUCH = 0.12; // 文字の範囲のうち、これより多く被写体に載ったら知らせる

let fontNames = null;
/** 同梱フォントと ~/.sokyu/fonts を、ファイル名(拡張子なし)で使えるようにし、名前の一覧を返す */
export function registerFonts() {
  if (fontNames) return fontNames;
  const names = new Set();
  for (const d of [join(ROOT, 'fonts'), join(USER_DIR, 'fonts')]) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!/\.(ttf|otf|ttc)$/i.test(f)) continue;
      const name = f.replace(/\.\w+$/, '');
      if (!GlobalFonts.registerFromPath(join(d, f), name)) continue;
      addFontFile(name, join(d, f));
      names.add(name);
    }
  }
  return (fontNames = [...names].sort());
}

/** shoot を渡すと、完成画像を作りながら、動画で別々に動かすための層を奥から順に shoot({name, kind, canvas, ...}) へ渡す */
export async function render(job, style, fmt, tuned = null, shoot = null) {
  registerFonts();
  const original = job;
  if (job.overrides) style = merge(style, job.overrides);
  checkStyle(style);
  const [W, H] = fmt.size;
  const u = Math.sqrt(W * H) / 1000; // 文字サイズなどの単位。面積で決まるので縦横比が変わっても印象がそろう
  const picked = pickLayout(style.layouts, fmt);
  let layout = structuredClone(picked.layout);
  if (fmt.name === 'reel' && picked.key !== 'reel') layout = squeezeForReel(layout);
  // 弱い順に、スタイル全体 → 配置ごと → overrides 全体 → overrides の配置ごと
  const mine = job.overrides ?? {}, mineHere = mine.layouts?.[picked.key] ?? {};
  style = { ...style, text: [layout.text, mine.text, mineHere.text].reduce(merge, style.text) };
  const badgeSpec = { ...style.badge, ...layout.badge, ...mine.badge, ...mineHere.badge };
  checkPhoto({ ...style.photo, ...job.photo });
  const warnings = [];
  const warn = (code, message) => warnings.push({ code, message });

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const prep = await preparePhoto(job, style, !!layout.product);
  if (layout.product && !prep.alpha) throw new Error(`このスタイルは切り抜いた商品を置くため、この写真では作れません(${prep.cutout.reasons.join('、') || '切り抜けません'})。subject で商品を囲む枠を指定するか、別のスタイルを使ってください`);
  const product = layout.product ? cutProduct(prep, { ...style.photo, ...job.photo }) : null;
  const img = prep.img;
  for (const [code, message] of prep.warnings) warn(code, message);
  const f = { ...style.photo, ...job.photo };
  const idle = product
    ? [['zoom', job.zoom], ['behind', job.behind], ['photo.background', job.photo?.background], ['photo.vignette', job.photo?.vignette], ['photo.tint', job.photo?.tint]]
    : [['product', job.product], ['photo.cutout', job.photo?.cutout && !job.behind && !f.background]];
  for (const [k, v] of idle) if (v) warn('no_effect', `${k} は、${product ? '切り抜いた商品を置くこのスタイル' : k === 'product' ? '商品を置く配置のないこのスタイル' : 'background か behind がないとき'}では使われません`);
  const logo = job.logo ? await loadPhoto(job.logo) : null;

  // --- 左右の向き: 文字の下が静かになる方を選ぶ
  const flip = job.flip ?? 'auto';
  const mirrored = mirror(layout);
  let flipped = flip === true;
  if (flip === 'auto' && layout.mirror && !product) {
    const score = (l) => {
      const c = paintPhoto(createCanvas(W, H), img, l, job, style);
      const a = analyse(c, W, H);
      return Math.max(...l.groups.map((g) => a.busy(g.rect)));
    };
    flipped = score(mirrored) < score(layout) * 0.85;
  }
  if (flipped) layout = mirrored;
  if (tuned) { layout.photo = { ...layout.photo, subjectAt: tuned.subjectAt }; job = { ...job, zoom: tuned.zoom }; }

  const colors = style.colors;
  const col = (name, tone) => {
    if (name === 'auto') name = tone === 'dark' ? 'ink' : 'paper';
    if (colors[name]) return colors[name];
    if (/^#/.test(name)) return name;
    throw new Error(`色 "${name}" が colors にありません`);
  };

  // 要素を1つだけ、透明な絵に描いて渡す。各要素は ctx に直接描くので、描きかけの絵を退避して使う
  let kept = null;
  const isolate = (draw, one = createCanvas(W, H)) => {
    const keep = (kept ??= createCanvas(W, H)), k = keep.getContext('2d'), o = one.getContext('2d');
    k.clearRect(0, 0, W, H);
    k.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, W, H);
    draw(ctx);
    o.clearRect(0, 0, W, H);
    o.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(keep, 0, 0);
    return one;
  };
  const grab = shoot && ((name, kind, draw, more) => shoot({ name, kind, canvas: isolate(draw), ...more }));

  // --- 下地
  ctx.fillStyle = col('paper');
  ctx.fillRect(0, 0, W, H);
  const win = product ? { scale: 1 } : paintPhoto(canvas, img, layout, job, style, true);
  if (win.scale > 1.35) warn('photo_lowres', `${fmt.name}: 写真を${win.scale.toFixed(1)}倍に拡大しています。横${Math.ceil(img.width * win.scale)}px以上の写真を使うと鮮明になります`);
  const area = { rect: layout.photo?.rect ?? [0, 0, 1, 1], radius: (layout.photo?.radius ?? 0) * u };
  grab?.('paper', 'paper', (c) => { c.fillStyle = col('paper'); c.fillRect(0, 0, W, H); });
  // paint: 大きさの違うキャンバスや、動画の別のコマにも同じ設定で写真を描く
  if (!product && !prep.solid) grab?.('photo', 'photo', () => paintPhoto(canvas, img, layout, job, style), { ...area, scale: win.scale, paint: (c, source = img) => paintPhoto(c, source, layout, job, style) });
  // 被写体だけの層: 色の面に載せるときと、文字を被写体の後ろに置くときに使う
  const subjectLayer = (source) => {
    const t = paintPhoto(createCanvas(W, H), source, layout, job, style);
    const m = createCanvas(W, H);
    maskPhoto(m, prep.alpha, layout, job);
    const x = t.getContext('2d');
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(m, 0, 0);
    return { layer: t, mask: m };
  };
  if (prep.solid) {
    const [px, py, pw, ph] = layout.photo?.rect ?? [0, 0, 1, 1];
    ctx.fillStyle = col(prep.solid);
    ctx.save();
    roundRect(ctx, px * W, py * H, pw * W, ph * H, (layout.photo?.radius ?? 0) * u);
    ctx.fill();
    ctx.restore();
    const { layer } = subjectLayer(prep.subject);
    ctx.drawImage(layer, 0, 0);
    grab?.('photo', 'backdrop', (c) => { c.fillStyle = col(prep.solid); roundRect(c, px * W, py * H, pw * W, ph * H, area.radius); c.fill(); }, area);
    grab?.('subject', 'subject', (c) => c.drawImage(layer, 0, 0));
  }
  const under = createCanvas(W, H); // 図形を載せる前の写真。読みやすくする影はこちらに落とす
  under.getContext('2d').drawImage(canvas, 0, 0);
  // with を持つ図形は、その要素のどれかを載せるときだけ描く
  const shapeList = (layout.shapes ?? []).filter((s) => !s.with || s.with.some((k) => job[k]));
  const shapes = (c = ctx) => { for (const s of shapeList) drawShape(c, s, W, H, u, col); };
  shapes();
  const spot = product && { ...layout.product, ...job.product, at: job.product?.at ?? layout.product.at, height: job.product?.height ?? layout.product.height };
  if (product) {
    const k = (spot.height * H) / product.height;
    if (k > 1.35) warn('photo_lowres', `${fmt.name}: 商品を${k.toFixed(1)}倍に拡大しています。大きい写真を使うと鮮明になります`);
  }

  // --- 文字のまとまり
  const ts = new Typesetter(ctx);
  const env = { ctx, ts, u, W, H, style, job, col, logo, warn };
  const placed = [], plans = [];
  for (const g of layout.groups) {
    const [rx, ry, rw, rh] = g.rect;
    const pad = (g.box?.pad ?? 0) * u;
    const R = { x: rx * W + pad, y: ry * H + pad, w: rw * W - pad * 2, h: rh * H - pad * 2 };
    const tone = g.tone ?? inkTone(g, style, col) ?? autoTone(g.box ? lum(parse(col(g.box.color))) : analyse(canvas, W, H).lum(g.rect)[1], g.scrim && !g.box, col);
    let node = null, scale = 1, e = null;
    // 指定された改行を守れる大きさを先に探し、だめなら途中での折り返しを許す。最後は、欠けるよりは小さくする
    for (const [keepLines, min] of [[true, 0.6], [false, 0.44], [false, 0.2]]) {
      for (scale = 1; scale >= min; scale -= 0.02) {
        e = { ...env, tone, scale, keepLines, align: g.align ?? 'left', note: { added: false } };
        node = build({ col: g.items, gap: g.gap, align: g.align }, e, R.w, R.h);
        if (!node || (node.w <= R.w + 0.5 && node.h <= R.h + 0.5 && !node.broken)) break;
      }
      if (!node || scale >= min) break;
    }
    if (!node) continue;
    if (e.note.added) warn('line_added', `${fmt.name}: 指定した改行では入らず、行を増やしました。1行を短くしてください`);
    const over = node.w > R.w + 0.5 || node.h > R.h + 0.5;
    const shown = Math.min(...node.keys.map((k) => shrink(k, scale)));
    if (over || shown < 0.44) warn('overflow', `${fmt.name}: 文字が多すぎて、標準の${Math.round(shown * 100)}%${over ? 'まで縮めても枠からはみ出しています' : 'に縮めました'}(${node.keys.join(', ')})。短くするか、要素を減らしてください`);
    else if (shown < 0.6) warn('text_shrunk', `${fmt.name}: 文字を標準の${Math.round(shown * 100)}%に縮めました(${node.keys.join(', ')})。短くすると強く見えます`);
    const align = g.align ?? 'left';
    const x = align === 'center' ? R.x + (R.w - node.w) / 2 : align === 'right' ? R.x + R.w - node.w : R.x;
    const y = g.valign === 'bottom' ? R.y + R.h - node.h : g.valign === 'middle' ? R.y + (R.h - node.h) / 2 : R.y;
    const bbox = [x / W, y / H, node.w / W, node.h / H];
    plans.push({ g, node, tone, x, y, pad, bbox, rect: [rx * W, ry * H, rw * W, rh * H] });
  }
  if (plans.some((p) => p.g.scrim)) {
    for (const p of plans) { const { g, tone, bbox } = p; if (g.scrim) p.shade = applyScrim(under, bbox, g.scrim, col(tone === 'dark' ? 'paper' : 'ink'), lum(parse(col('auto', tone)))); }
    ctx.drawImage(under, 0, 0);
    shapes();
  }
  if (shoot) {
    for (const [i, p] of plans.entries()) if (p.shade) grab(`scrim-${i + 1}`, 'scrim', (c) => { c.fillStyle = shadeFill(c, p.shade); c.fillRect(0, 0, W, H); });
    shapeList.forEach((s, i) => grab(`shape-${i + 1}`, 'shape', (c) => drawShape(c, s, W, H, u, col)));
  }
  const behind = job.behind && prep.alpha && !product ? plans.find((p) => flatKeys(p.g.items).includes('headline')) : null;
  const check = (marks, base) => {
    // 別のまとまりの文字とぶつかっていないか。前のまとまりの分だけと比べる
    const hit = new Set();
    for (const m of marks) for (const o of placed) {
      const w = Math.min(m.x + m.w, o.x + o.w) - Math.max(m.x, o.x), h = Math.min(m.y + m.h, o.y + o.h) - Math.max(m.y, o.y);
      if (m.key !== 'badge' && m.key !== o.key && Math.min(w, h) > 0.12 * Math.min(m.size, o.size)) hit.add(`${o.key} と ${m.key}`);
    }
    if (hit.size) warn('text_overlap', `${fmt.name}: ${[...hit].join('、')} の文字が重なっています。どちらかを短くしてください`);
    for (const m of marks) {
      placed.push(m);
      const r = [m.x / W, m.y / H, m.w / W, m.h / H];
      const [t, rr, b, l] = fmt.safe;
      if (r[1] < t - 0.004 || r[1] + r[3] > 1 - b + 0.004 || r[0] < l - 0.004 || r[0] + r[2] > 1 - rr + 0.004) warn('unsafe_area', `${fmt.name}: ${m.key} が${t ? 'アプリの表示と重なる範囲に入っているか、' : ''}画像の端で切れています`);
      if (!m.color) continue; // バッジとロゴは位置だけを見る
      const lt = lum(parse(m.color));
      const bg = m.bg ? [lum(parse(m.bg))] : [base.lum(r)[0], base.lum(r)[2]];
      const c = Math.min(...bg.map((b) => ratio(lt, b)));
      const need = m.size >= 34 * u ? 3 : 4.5;
      if (!m.outlined && c < need - 0.05) warn('low_contrast', `${fmt.name}: ${m.key} の文字と背景の明暗差が${c.toFixed(1)}:1です(目安${need}:1以上)${m.bg ? readable(m, need) : ''}`);
      if (m.size < 19 * u) warn('small_text', `${fmt.name}: ${m.key} の文字が小さく、スマホで読みにくい大きさです`);
    }
  };
  // 商品を置く配置では、layer が back の文字 → 商品 → 残りの文字、の順に重ねる
  const back = product ? plans.filter((p) => p.g.layer === 'back') : [];
  const order = behind ? [behind, ...plans.filter((p) => p !== behind)] : [...back, ...plans.filter((p) => !back.includes(p))];
  let productMask = null;
  const backMarks = [];
  const putProduct = () => {
    productMask = createCanvas(W, H);
    drawProduct(productMask.getContext('2d'), product, spot, W, H, u);
    drawProduct(ctx, product, spot, W, H, u, col);
    grab?.('product', 'product', (c) => drawProduct(c, product, spot, W, H, u, col));
    if (backMarks.length && coverage(productMask, backMarks) > 0.35) warn('text_hidden', `${fmt.name}: 商品の後ろの文字が隠れすぎています。product の at か height を変えてください`);
  };
  // 商品や被写体に載った文字を、要素ごとに知らせる
  let watched = null;
  if (!product && (prep.alpha || prep.watch)) maskPhoto((watched = createCanvas(W, H)), prep.alpha ?? prep.watch, layout, job);
  // 被写体の上に載る、透けない面を集める。最後に、被写体がどれだけ隠れたかを測る
  const cover = watched && createCanvas(W, H).getContext('2d');
  if (cover) for (const s of shapeList) if (['rect', 'arc', 'slant', 'circle'].includes(s.type) && (s.opacity ?? 1) >= 0.5) drawShape(cover, { ...s, opacity: 1 }, W, H, u, col);
  const onSubject = (marks) => {
    if (!product && !watched) return;
    const hits = [];
    for (const key of new Set(marks.map((m) => m.key))) {
      const part = coverage(productMask ?? watched, marks.filter((m) => m.key === key));
      if (part > TOUCH) hits.push(`${key}(約${Math.round(part * 100)}%)`);
    }
    if (hits.length) warn('text_on_subject', `${fmt.name}: ${hits.join('、')} が${product ? '商品' : '被写体'}に重なっています。${product ? 'product の at か height' : 'focus か zoom、文字の配置'}を変えてください。意図した重なりなら、商品名や顔が隠れていないかを見て確かめてください`);
  };
  for (const plan of order) {
    if (product && !productMask && !back.includes(plan)) putProduct();
    const { g, node, x, y, pad, rect } = plan;
    const tilted = (draw, c = ctx) => {
      c.save();
      if (g.rotate) {
        c.translate(x + node.w / 2, y + node.h / 2);
        c.rotate((g.rotate * Math.PI) / 180);
        c.translate(-x - node.w / 2, -y - node.h / 2);
      }
      draw();
      c.restore();
    };
    if (g.box) for (const c of cover ? [ctx, cover] : [ctx]) tilted(() => {
      c.fillStyle = col(g.box.color);
      const b = g.box.fill === 'rect' ? rect : [x - pad, y - pad, node.w + pad * 2, node.h + pad * 2];
      roundRect(c, ...b, (g.box.radius ?? 0) * u);
      c.fill();
    }, c);
    if (g.box) grab?.(`box-${plans.indexOf(plan) + 1}`, 'box', (c) => tilted(() => { c.fillStyle = col(g.box.color); roundRect(c, ...(g.box.fill === 'rect' ? rect : [x - pad, y - pad, node.w + pad * 2, node.h + pad * 2]), (g.box.radius ?? 0) * u); c.fill(); }), { keys: [...new Set(node.keys)] });
    let base = analyse(canvas, W, H);
    const drawNode = (list, skip) => tilted(() => node.draw(x, y, list, skip));
    const marks = [];
    // 要素ごとの層。pieces は、1文字ずつ・1行ずつ動かすときに、その分だけを描く
    const grabTexts = (ok) => {
      for (const key of new Set(node.keys)) if (ok(key)) {
        const own = [], alone = (k) => k.keys.length === 1 && k.keys[0] !== key;
        const page = createCanvas(W, H), only = (set) => { picking = set; try { return isolate(() => drawNode([], alone), page); } finally { picking = null; } };
        // 画面と同じ大きさの絵は1枚を使い回し、take で必要な分だけを取り出す
        const pieces = (split, take) => {
          const seen = [];
          only({ seen });
          const lines = [...new Set(seen.map((q) => q.line))];
          const sets = split === 'lines' ? lines.map((l) => seen.filter((q) => q.line === l).map((q) => q.g)) : seen.map((q) => [q.g]);
          return [take(only({ deco: true })), ...sets.map((q) => take(only({ only: new Set(q) })))]; // 先頭は、帯やマーカーなど字以外の部分
        };
        grab(key, 'text', () => drawNode(own, alone), { marks: own, pieces: TEXT_KEYS.includes(key) ? pieces : null });
      }
    };
    if (plan === behind) {
      // 見出し → 被写体 → 色の面 → 残りの文字、の順に重ねる
      const only = (yes) => (k) => k.keys.length === 1 && (k.keys[0] === 'headline') !== yes;
      drawNode(marks, only(true));
      const { layer } = subjectLayer(prep.subject ?? img);
      if (!tuned) { // 見出しの位置が決まったので、少しだけ重なる切り抜き方を探して描き直す
        const best = marks.length && tuneBehind(prep.alpha, marks, layout, job, W, H);
        if (best) { shoot?.({ kind: 'restart' }); return render({ ...job, flip: flipped }, style, fmt, best, shoot); }
      }
      // 色の面の上では、被写体も見出しも面より手前に出さない
      const lx = layer.getContext('2d');
      lx.globalCompositeOperation = 'source-atop'; shapes(lx);
      lx.globalCompositeOperation = 'destination-out'; shapes(lx);
      const hidden = coverage(layer, marks);
      if (hidden > 0.3 || (tuned?.worst ?? 0) > 0.8) { // 読めなくなるなら、見出しは手前に置く
        shoot?.({ kind: 'restart' });
        const r = await render({ ...original, flip: flipped, behind: false, photo: { ...original.photo, background: f.background ?? {} } }, style, fmt, null, shoot);
        r.warnings = r.warnings.filter((w) => w.code !== 'text_on_subject' || !/headline/.test(w.message)); // behind を勧める警告は、試したあとなので出さない
        r.warnings.push({ code: 'headline_hidden', message: `${fmt.name}: 被写体に隠れて読めなくなるため、見出しを手前に置きました。見出しを短くするか、被写体の上に余白のある写真を使ってください` });
        return r;
      }
      if (shoot) grabTexts((k) => k === 'headline');
      ctx.drawImage(layer, 0, 0);
      grab?.(prep.solid ? 'subject' : 'photo', 'cover', (c) => c.drawImage(layer, 0, 0), prep.solid ? {} : area); // 見出しの手前に重ねる分。下の写真と一緒に動かす
      if (hidden < 0.01) warn('behind_no_effect', `${fmt.name}: 見出しと被写体が重ならないため、後ろに置いた効果が出ていません`);
      const rest = [];
      const later = analyse(canvas, W, H);
      drawNode(rest, only(false));
      if (shoot) grabTexts((k) => k !== 'headline');
      onSubject(rest);
      check(marks, base);
      base = later;
      check(rest, base);
      continue;
    }
    drawNode(marks);
    if (shoot) grabTexts(() => true);
    if (back.includes(plan)) backMarks.push(...marks);
    else onSubject(marks);
    check(marks, base);
  }
  if (product && !productMask) putProduct();
  // --- バッジ
  if (job.badge && layout.badge) {
    const b = drawBadge(env, { ...badgeSpec, at: layout.badge.at }, job.badge);
    grab?.('badge', 'badge', () => drawBadge(env, { ...badgeSpec, at: layout.badge.at }, job.badge));
    const hit = new Set();
    for (const m of placed) {
      const nx = Math.max(m.x, Math.min(b.x, m.x + m.w)), ny = Math.max(m.y, Math.min(b.y, m.y + m.h));
      if (Math.hypot(nx - b.x, ny - b.y) < b.r * 0.96) hit.add(m.key);
    }
    if (hit.size) warn('badge_overlap', `${fmt.name}: バッジが ${[...hit].join(', ')} に重なっています`);
    if (cover) { cover.beginPath(); cover.arc(b.x, b.y, b.r, 0, Math.PI * 2); cover.fill(); }
    check([{ key: 'badge', x: b.x - b.r, y: b.y - b.r, w: b.r * 2, h: b.r * 2 }]);
  } else if (job.badge) warn('not_shown', `${fmt.name}: このスタイルの配置にはバッジの場所がありません`);

  if (cover) {
    const seen = inkArea(watched);
    cover.globalCompositeOperation = 'source-in';
    cover.drawImage(watched, 0, 0);
    const part = seen ? inkArea(cover.canvas) / seen : 0;
    if (part > HIDE) warn('subject_hidden', `${fmt.name}: 被写体の約${Math.round(part * 100)}%が、色の面かバッジに隠れています。focus か zoom で被写体をずらすか、面やバッジの位置を変えてください。意図した重なりなら、顔や商品名が隠れていないかを見て確かめてください`);
  }

  const used = new Set(['badge', ...layout.groups.flatMap((g) => flatKeys(g.items))]);
  for (const k of CONTENT_KEYS) if (job[k] && !used.has(k)) warn('not_shown', `${fmt.name}: ${k} はこのスタイルの配置では表示されません`);
  if (ts.missing.size) warn('missing_glyph', `書体にない字があります: ${[...ts.missing].join(' ')}。別の字に替えるか、overrides で書体を変えてください`);
  return { canvas, colors: style.colors, layout: picked.key, flipped, auto: prep.auto, cutout: prep.cutout, unwatched: !product && !prep.alpha && !prep.watch, warnings: dedupe(warnings) };
}

/** 単色の面に載る文字が読みにくいとき、いちばん近い読める色を警告に添える。面の色で届かなければ、文字の色で探す */
export function readable({ color, bg }, need) {
  for (const [name, from, on] of [['背景', bg, color], ['文字', color, bg]]) {
    const to = shades(from, [on], { mins: [need] }).recommended[0][need];
    if (to) return `。${name}の色 ${from} を ${to.color} にすると${to.contrast[on.toLowerCase()].toFixed(2)}:1になります`;
  }
  return '';
}

/** auto の文字色: 背景の明るさに対して、ink と paper のうち明暗差が大きいほうを選ぶ。影を敷くまとまりでは、影で差を作れるので、写真の明るさで決める */
function autoTone(back, scrim, col) {
  if (scrim) return back > 0.36 ? 'dark' : 'light';
  const gap = (name) => ratio(back, lum(parse(col(name))));
  return gap('ink') > gap('paper') ? 'dark' : 'light';
}

/** 影を敷くまとまりで、文字の色が決まっているときは、その色が読める向きに影を付ける */
function inkTone(g, style, col) {
  if (!g.scrim || g.box) return null;
  const key = flatKeys(g.items).includes('headline') ? 'headline' : flatKeys(g.items)[0], c = style.text[key]?.color;
  if (!c || c === 'auto') return null;
  return lum(parse(col(c))) > 0.36 ? 'light' : 'dark';
}

const flatKeys = (items) => items.flatMap((i) => (typeof i === 'string' ? [i] : flatKeys(i.row ?? i.col)));
const dedupe = (w) => [...new Map(w.map((x) => [x.message, x])).values()];

// ---------- 写真と図形
function paintPhoto(canvas, img, layout, job, style, info) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const p = layout.photo ?? {};
  const [rx, ry, rw, rh] = p.rect ?? [0, 0, 1, 1];
  const w = rw * W, h = rh * H;
  const c = cropWindow(img, w, h, { focus: job.focus, subjectAt: p.subjectAt, zoom: job.zoom });
  const f = { ...style.photo, ...job.photo };
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  roundRect(ctx, rx * W, ry * H, w, h, ((p.radius ?? 0) * Math.sqrt(W * H)) / 1000);
  ctx.clip();
  ctx.filter = `brightness(${f.brightness ?? 1}) contrast(${f.contrast ?? 1}) saturate(${f.saturate ?? 1})`;
  if (needsRetouch(f)) {
    // 写真の範囲だけを別に描いて補正する。明るさ・コントラスト・彩度は先にかける
    const gw = Math.max(1, Math.round(w)), gh = Math.max(1, Math.round(h));
    const layer = createCanvas(gw, gh);
    const l = layer.getContext('2d');
    l.imageSmoothingQuality = 'high';
    l.filter = ctx.filter;
    l.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, gw, gh);
    const px = l.getImageData(0, 0, gw, gh);
    retouch(px.data, gw, gh, f, { u: Math.sqrt(W * H) / 1000, toPhoto: (x, y) => [(c.x + (x / gw) * c.w) / img.width, (c.y + (y / gh) * c.h) / img.height] });
    l.putImageData(px, 0, 0);
    ctx.filter = 'none';
    ctx.drawImage(layer, rx * W, ry * H, w, h);
  } else ctx.drawImage(img, c.x, c.y, c.w, c.h, rx * W, ry * H, w, h);
  ctx.filter = 'none';
  if (f.tint) {
    ctx.globalCompositeOperation = f.tint.mode ?? 'multiply';
    ctx.globalAlpha = f.tint.opacity ?? 0.2;
    ctx.fillStyle = style.colors[f.tint.color] ?? rgba(f.tint.color);
    ctx.fillRect(rx * W, ry * H, w, h);
  }
  ctx.restore();
  return info ? { scale: c.scale } : canvas;
}

/** 見出しが少し隠れ、読める字が残り、被写体が枠から切れにくい切り抜き方を選ぶ */
function tuneBehind(alpha, marks, layout, job, W, H) {
  const k = 160 / Math.max(W, H), w = Math.round(W * k), h = Math.round(H * k);
  const src = createCanvas(Math.round((alpha.width * 200) / Math.max(alpha.width, alpha.height)), Math.round((alpha.height * 200) / Math.max(alpha.width, alpha.height)));
  src.getContext('2d').drawImage(alpha, 0, 0, src.width, src.height);
  const sum = (d) => { let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s / 255; };
  const total = sum(src.getContext('2d').getImageData(0, 0, src.width, src.height).data) / (src.width * src.height);
  const base = job.zoom ?? 1, rect = layout.photo?.rect ?? [0, 0, 1, 1];
  let best = null;
  for (const zoom of [base, base * 1.12, base * 1.26]) for (const sx of [0.35, 0.42, 0.5, 0.58, 0.65]) for (let sy = 0.3; sy < 0.95; sy += 0.05) {
    const c = createCanvas(w, h), l = { ...layout, photo: { ...layout.photo, subjectAt: [sx, sy] } }, j = { ...job, zoom };
    maskPhoto(c, src, l, j);
    const d = c.getContext('2d').getImageData(0, 0, w, h).data;
    let cover = 0, lost = 0, cells = 0, worst = 0;
    for (const m of marks) {
      const n = Math.max(1, Math.round(m.w / m.size));
      for (let q = 0; q < n; q++) {
        let s = 0, t = 0;
        for (let y = Math.floor(m.y * k); y < (m.y + m.h) * k; y++) for (let x = Math.floor((m.x + (m.w * q) / n) * k); x < (m.x + (m.w * (q + 1)) / n) * k; x++) if (x >= 0 && y >= 0 && x < w && y < h) { s += d[(y * w + x) * 4 + 3] / 255; t++; }
        const v = t ? s / t : 0;
        cover += v; lost += Math.max(0, v - 0.45); worst = Math.max(worst, v); cells++;
      }
    }
    cover /= cells; lost /= cells;
    const win = cropWindow(src, rect[2] * W, rect[3] * H, { focus: job.focus, subjectAt: [sx, sy], zoom });
    const seen = sum(d) / (w * h * rect[2] * rect[3]) * ((win.w * win.h) / (src.width * src.height)) / (total || 1);
    const score = Math.abs(cover - 0.13) * 4 + lost * 6 + Math.max(0, worst - 0.55) * 2.5 + (1 - Math.min(1, seen)) * 4 + (zoom / base - 1) * 0.6 + Math.abs(sx - 0.5) * 0.2;
    if (!best || score < best.score - 1e-6) best = { score, worst, subjectAt: [sx, sy], zoom };
  }
  return best;
}

/** 塗られている面積。縮小して数える */
function inkArea(canvas) {
  const k = 200 / Math.max(canvas.width, canvas.height), c = createCanvas(Math.ceil(canvas.width * k), Math.ceil(canvas.height * k)), x = c.getContext('2d');
  x.drawImage(canvas, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let s = 0;
  for (let i = 3; i < d.length; i += 4) s += d[i];
  return s;
}

/** 文字の範囲のうち、被写体に隠れる割合 */
function coverage(mask, marks) {
  let s = 0, n = 0;
  for (const m of marks) {
    const d = mask.getContext('2d').getImageData(Math.max(0, m.x | 0), Math.max(0, m.y | 0), Math.max(1, m.w | 0), Math.max(1, m.h | 0)).data;
    for (let i = 3; i < d.length; i += 16) { s += d[i]; n += 255; }
  }
  return n ? s / n : 0;
}

/** 写真と同じ切り抜き方で、被写体の透明度だけを置く */
function maskPhoto(canvas, alpha, layout, job) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, p = layout.photo ?? {};
  const [rx, ry, rw, rh] = p.rect ?? [0, 0, 1, 1];
  const c = cropWindow(alpha, rw * W, rh * H, { focus: job.focus, subjectAt: p.subjectAt, zoom: job.zoom });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(alpha, c.x, c.y, c.w, c.h, rx * W, ry * H, rw * W, rh * H);
}

/** 切り抜いた被写体を、写真の補正をかけ、余白を除いて取り出す */
function cutProduct(prep, f) {
  const key = JSON.stringify(f);
  if (prep.product?.key === key) return prep.product.canvas;
  const { alpha, subject } = prep;
  const c = createCanvas(subject.width, subject.height), x = c.getContext('2d');
  x.filter = `brightness(${f.brightness ?? 1}) contrast(${f.contrast ?? 1}) saturate(${f.saturate ?? 1})`;
  x.drawImage(subject, 0, 0);
  x.filter = 'none';
  const tones = { ...f, vignette: 0 };
  if (needsRetouch(tones)) {
    const px = x.getImageData(0, 0, c.width, c.height);
    retouch(px.data, c.width, c.height, tones, { u: Math.max(c.width, c.height) / 1000, toPhoto: (a, b) => [a / c.width, b / c.height] });
    x.putImageData(px, 0, 0);
  }
  x.globalCompositeOperation = 'destination-in';
  x.imageSmoothingQuality = 'high';
  x.drawImage(alpha, 0, 0, c.width, c.height);
  const w = c.width, d = new Uint32Array(x.getImageData(0, 0, w, c.height).data.buffer), ink = (i) => d[i] >>> 24 > 24;
  let l = w, t = c.height, r = 0, b = 0;
  for (let j = 0; j < c.height; j++) { // 行ごとに、左端と右端の画素だけを探す
    const o = j * w;
    let p = 0, q = w - 1;
    while (p < w && !ink(o + p)) p++;
    if (p === w) continue;
    while (!ink(o + q)) q--;
    if (p < l) l = p;
    if (q > r) r = q;
    if (j < t) t = j;
    b = j;
  }
  if (r < l) throw new Error('切り抜いた結果に何も残っていません。photo.cutout を見直してください');
  const o = createCanvas(r - l + 1, b - t + 1);
  o.getContext('2d').drawImage(c, -l, -t);
  prep.product = { key, canvas: o };
  return o;
}

/** 商品を1点に置く。at は商品の中心、height は画像の高さに対する割合。col を渡したときだけ影を落とす */
function drawProduct(ctx, img, p, W, H, u, col) {
  const h = p.height * H, w = (img.width * h) / img.height;
  const put = () => {
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(p.at[0] * W, p.at[1] * H);
    ctx.rotate(((p.rotate ?? 0) * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  };
  if (col && p.shadow) {
    const list = Array.isArray(p.shadow) ? p.shadow : [p.shadow];
    for (const s of list) {
      ctx.save();
      ctx.shadowColor = rgba(col(s.color ?? 'ink'), s.opacity ?? 0.3);
      ctx.shadowBlur = (s.blur ?? 40) * u;
      ctx.shadowOffsetX = (s.x ?? 0) * u;
      ctx.shadowOffsetY = (s.y ?? 20) * u;
      put();
      ctx.restore();
    }
  }
  put();
}

function drawShape(ctx, s, W, H, u, col) {
  if (s.type === 'circle' || s.type === 'dots') {
    ctx.save();
    ctx.fillStyle = rgba(col(s.color), s.opacity ?? 1);
    const dot = (x, y) => { ctx.beginPath(); ctx.arc(x, y, (s.size * u) / 2, 0, Math.PI * 2); ctx.fill(); };
    if (s.type === 'circle') dot(s.at[0] * W, s.at[1] * H);
    else { // 1段ごとに半分ずらした水玉
      const g = s.gap * u;
      for (let j = 0, y = 0; y < H + g; y += g * 0.866, j++) for (let x = j % 2 ? -g / 2 : 0; x < W + g; x += g) dot(x, y);
    }
    ctx.restore();
    return;
  }
  const [x, y, w, h] = [s.rect[0] * W, s.rect[1] * H, s.rect[2] * W, s.rect[3] * H];
  ctx.save();
  ctx.fillStyle = rgba(col(s.color), s.opacity ?? 1);
  if (s.type === 'rect') { roundRect(ctx, x, y, w, h, (s.radius ?? 0) * u); ctx.fill(); }
  else if (s.type === 'arc') { // 上辺がゆるく弧を描く面。depth が正なら中央が盛り上がる
    const d = (s.depth ?? 60) * u;
    if (s.edge === 'bottom') { ctx.translate(0, 2 * y + h); ctx.scale(1, -1); }
    ctx.beginPath();
    ctx.moveTo(x, y + Math.max(0, d));
    ctx.quadraticCurveTo(x + w / 2, y + Math.max(0, d) - d * 2, x + w, y + Math.max(0, d));
    ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
  } else if (s.type === 'slant') { // 上辺が斜めの面
    const d = (s.depth ?? 60) * u;
    ctx.beginPath();
    ctx.moveTo(x, y + Math.max(0, d)); ctx.lineTo(x + w, y + Math.max(0, -d));
    const e = s.both ? d : 0; // both: 下辺も同じ角度にして帯にする
    ctx.lineTo(x + w, y + h - Math.max(0, e)); ctx.lineTo(x, y + h - Math.max(0, -e)); ctx.closePath(); ctx.fill();
  } else if (s.type === 'gradient') {
    const v = { up: [0, y + h, 0, y], down: [0, y, 0, y + h], left: [x + w, 0, x, 0], right: [x, 0, x + w, 0] }[s.dir ?? 'up'];
    const g = ctx.createLinearGradient(...v);
    ease(g, col(s.color), s.opacity ?? 0.7, 0);
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  } else if (s.type === 'frame') {
    ctx.strokeStyle = rgba(col(s.color), s.opacity ?? 1);
    ctx.lineWidth = (s.width ?? 4) * u;
    ctx.strokeRect(x, y, w, h);
  } else throw new Error(`図形 "${s.type}" はありません(rect / arc / slant / gradient / frame / circle / dots)`);
  ctx.restore();
}

function ease(g, color, a, hold) {
  if (hold > 0) g.addColorStop(0, rgba(color, a));
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    g.addColorStop(Math.min(1, hold + (1 - hold) * t), rgba(color, a * (0.5 + 0.5 * Math.cos(Math.PI * t))));
  }
}

/** 文字が読める明暗差になるまで、端からのグラデーションを少しずつ濃くする */
function applyScrim(canvas, [bx, by, bw, bh], edge, color, textLum) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d');
  const reach = { top: by + bh, bottom: 1 - by, left: bx + bw, right: 1 - bx }[edge];
  const len = Math.min(1, reach + 0.28);
  const v = { top: [0, 0, 0, H * len], bottom: [0, H, 0, H * (1 - len)], left: [0, 0, W * len, 0], right: [W, 0, W * (1 - len), 0] }[edge];
  const tmp = createCanvas(W, H);
  const t = tmp.getContext('2d');
  const shade = { v, color, a: 0, hold: (reach / len) * 0.8 };
  for (let a = 0; a <= 0.9; a += 0.09) {
    t.drawImage(canvas, 0, 0);
    shade.a = a;
    if (a > 0) {
      t.fillStyle = shadeFill(t, shade);
      t.fillRect(0, 0, W, H);
    }
    const an = analyse(tmp, W, H);
    const worst = [0, 1, 2, 3].map((i) => an.lum([bx, by + (bh * i) / 4, bw, bh / 4])).flatMap(([lo, , hi]) => [ratio(textLum, lo), ratio(textLum, hi)]);
    if (Math.min(...worst) >= 4.7) break;
  }
  ctx.drawImage(tmp, 0, 0);
  return shade.a > 0 ? shade : null;
}
function shadeFill(ctx, { v, color, a, hold }) {
  const g = ctx.createLinearGradient(...v);
  ease(g, color, a, hold);
  return g;
}

// 動画の文字分割: 描く字や飾りを絞り込む。null ならすべて描く
let picking = null;
const wants = (g, line) => {
  if (!picking) return true;
  if (picking.seen) { if (g.t.trim()) picking.seen.push({ g, line }); return false; }
  return !!picking.only?.has(g);
};
const wantsDeco = () => !picking || !!picking.deco;

// ---------- 要素の組み立て: 各要素は {w, h, draw(x, y, marks)} を返す
function build(item, env, maxW, maxH) {
  if (typeof item === 'string') return buildElement(item, env, maxW, maxH);
  const { u } = env;
  const gap = (item.gap ?? 24) * u * Math.max(0.6, env.scale);
  const list = item.row ?? item.col;
  if (item.row) {
    const inner = { ...env, align: 'left' };
    let kids = list.map((i) => ({ i, k: build(i, inner, maxW, maxH) })).filter((q) => q.k);
    if (!kids.length) return null;
    const room = maxW - gap * (kids.length - 1), total = kids.reduce((a, q) => a + q.k.w, 0);
    if (total > room) { // 入りきらないときは、文章のある方を残りの幅で折り返す
      const soft = kids.filter((q) => q.k.keys.some((key) => ['headline', 'eyebrow', 'sub', 'note'].includes(key)));
      const sum = soft.reduce((a, q) => a + q.k.w, 0), left = room - (total - sum);
      if (left > 0) for (const q of soft) q.k = build(q.i, inner, (left * q.k.w) / sum, maxH);
    }
    kids = kids.map((q) => q.k);
    const w = kids.reduce((a, k) => a + k.w, 0) + gap * (kids.length - 1);
    const h = Math.max(...kids.map((k) => k.h));
    const spread = item.justify === 'between' && kids.length > 1;
    const outW = spread ? Math.max(w, maxW) : w;
    return {
      w: outW, h, keys: kids.flatMap((k) => k.keys), broken: kids.some((k) => k.broken),
      draw(x, y, marks, skip) {
        const extra = spread ? (outW - w) / (kids.length - 1) : 0;
        for (const k of kids) {
          const dy = item.valign === 'top' ? 0 : item.valign === 'bottom' ? h - k.h : (h - k.h) / 2;
          if (!skip?.(k)) k.draw(x, y + dy, marks, skip);
          x += k.w + gap + extra;
        }
      },
    };
  }
  const align = item.align ?? env.align;
  const kids = list.map((i) => build(i, item.align ? { ...env, align } : env, maxW, maxH)).filter(Boolean);
  if (!kids.length) return null;
  const w = Math.max(...kids.map((k) => k.w));
  const h = kids.reduce((a, k) => a + k.h, 0) + gap * (kids.length - 1);
  return {
    w, h, keys: kids.flatMap((k) => k.keys), broken: kids.some((k) => k.broken),
    draw(x, y, marks, skip) {
      for (const k of kids) {
        const dx = align === 'center' ? (w - k.w) / 2 : align === 'right' ? w - k.w : 0;
        if (!skip?.(k)) k.draw(x + dx, y, marks, skip);
        y += k.h + gap;
      }
    },
  };
}

function buildElement(key, env, maxW, maxH) {
  const { job, style, u, logo } = env;
  if (!job[key]) return null;
  if (key === 'logo') {
    const s = style.logo ?? {};
    const k = Math.min(((s.width ?? 200) * u) / logo.width, ((s.height ?? 70) * u) / logo.height);
    const w = logo.width * k, h = logo.height * k;
    return { w, h, keys: [key], draw(x, y, marks) { env.ctx.drawImage(logo, x, y, w, h); marks.push({ key, x, y, w, h, size: h }); } };
  }
  const spec = style.text[key];
  if (!spec) throw new Error(`スタイルの text に ${key} の定義がありません`);
  const k = shrink(key, env.scale);
  if (key === 'price') return buildPrice(spec, env, k);
  if (key === 'cta') return buildCta(spec, env, k, maxW);
  if (key === 'points') return buildPoints(spec, env, k, maxW);
  return buildText(key, job[key], spec, env, k, maxW, maxH);
}

/** 枠に合わせる縮め方。見出しを先に縮め、価格と小さい文字は控えめにする。それでも入らないときは、全部を同じ割合で縮める */
function shrink(key, scale) {
  const soft = key === 'headline' ? 1 : key === 'price' ? 0.75 : 0.45;
  return (1 - (1 - Math.max(scale, 0.44)) * soft) * Math.min(1, scale / 0.44);
}

const spacingOf = ({ tracking, kerning, kerningAmount, punctuation, autospace, pairs, nudge }) => ({ tracking, kerning, kerningAmount, punctuation, autospace, pairs, nudge });
const lineSpec = (spec, size) => ({ ...spec, size });

function buildText(key, src, spec, env, k, maxW, maxH) {
  const { ctx, ts, u, col, tone } = env;
  const size = spec.size * u * k;
  const ls = lineSpec(spec, size);
  const color = col(spec.color ?? 'auto', tone);
  // onLight: 文字を濃い色にする明るい背景での、強調の見せ方
  const emphasis = (tone === 'dark' && spec.emphasis?.onLight) || spec.emphasis;
  const emColor = emphasis?.color ? col(emphasis.color, tone) : color;
  ls.emScale = emphasis?.scale;
  const over = (lines) => { const n = String(src).split('\n').length; if (lines.length <= n || !/\n/.test(src)) return false; if (!env.keepLines) env.note.added = true; return env.keepLines; };
  const lh = (spec.lineHeight ?? 1.4) * size;

  if (spec.vertical) {
    const { lines, broken } = ts.wrap(src, ls, maxH);
    // 強調で大きくした列は、その分だけ幅を取る
    const mids = [];
    let w = 0;
    lines.forEach((l, i) => { w += i ? lh - size + (lines[i - 1].size + l.size) / 2 : l.size / 2; mids.push(w); });
    w += lines.at(-1).size / 2;
    const drop = (i) => (spec.stagger ?? 0) * size * i; // 列ごとに下げる量
    const h = Math.max(...lines.map((l, i) => l.height + drop(i)));
    return {
      w, h, keys: [key],
      broken: broken || over(lines),
      draw(x, y, marks) {
        lines.forEach((l, i) => {
          const cx = x + w - mids[i];
          for (const g of l.glyphs) if (wants(g, l)) drawVerticalGlyph(ctx, g, cx, y + drop(i), painter(ctx, spec, g.em ? emColor : color, size, col, tone));
          for (const r of inkRuns(l, color, emColor, 'y')) marks.push({ key, x: cx - l.size / 2, y: y + drop(i) + r.from, w: l.size, h: r.to - r.from, color: r.color, size, outlined: !!spec.stroke });
        });
      },
    };
  }
  const band = spec.band;
  const padX = (band?.padX ?? 0) * size, padY = (band?.padY ?? 0) * size;
  const wr = ts.wrap(src, ls, maxW - padX * 2);
  const { lines } = wr;
  const heights = lines.map((l) => (band ? l.size * 1.0 + padY * 2 : l.size));
  const step = (i) => (band ? heights[i] + (band.gap ?? 0.08) * size : Math.max(lh, lines[i].size * (spec.lineHeight ?? 1.4) * 0.92));
  let h = 0;
  const tops = lines.map((_, i) => { const t = h; h += i < lines.length - 1 ? step(i) : heights[i]; return t; });
  const w = Math.max(...lines.map((l) => l.width)) + padX * 2;
  return {
    w, h, broken: wr.broken || over(lines) || (spec.maxLines && lines.length > Math.max(spec.maxLines, String(src).split('\n').length)), keys: [key],
    draw(x, y, marks) {
      const align = spec.align ?? env.align;
      const place = (l) => (align === 'center' ? (w - l.width + l.hang) / 2 - padX : align === 'right' ? w - l.width - padX * 2 : 0);
      if (band && wantsDeco()) lines.forEach((l, i) => {
        ctx.fillStyle = col(band.color, tone);
        const bx = x + place(l), by = y + tops[i], bw = l.width + padX * 2, sk = (band.skew ?? 0) * heights[i];
        ctx.beginPath();
        if (sk) { ctx.moveTo(bx + sk, by); ctx.lineTo(bx + bw + sk, by); ctx.lineTo(bx + bw - sk, by + heights[i]); ctx.lineTo(bx - sk, by + heights[i]); ctx.closePath(); }
        else roundRect(ctx, bx, by, bw, heights[i], (band.radius ?? 0) * size);
        ctx.fill();
      });
      lines.forEach((l, i) => {
        const bx = x + place(l) + padX, base = y + tops[i] + padY + l.size * 0.88;
        const mk = emphasis?.marker;
        if (mk && wantsDeco()) for (const r of emRuns(l)) {
          ctx.fillStyle = col(mk.color, tone);
          const mh = size * (mk.height ?? 0.32);
          ctx.fillRect(bx + r[0] - size * 0.04, base + size * 0.1 - mh, r[1] - r[0] + size * 0.08, mh);
        }
        drawLine(ctx, l, bx, base, spec, color, emColor, size, col, tone);
        for (const r of inkRuns(l, color, emColor, 'x')) marks.push({ key, x: bx + r.from, y: y + tops[i] + padY, w: r.to - r.from, h: l.size, color: r.color, size, bg: band ? col(band.color, tone) : null, outlined: !!spec.stroke });
      });
    },
  };
}

/** 行を、同じ色が続く範囲に分ける */
function inkRuns(l, color, emColor, axis) {
  const out = [];
  for (const g of l.glyphs) {
    const c = g.em ? emColor : color, from = Math.max(0, g[axis]), to = g.x0 + g.w, last = out.at(-1);
    if (last?.color === c) last.to = Math.max(last.to, to); else out.push({ color: c, from, to });
  }
  return out;
}

function emRuns(l) {
  const out = [];
  l.glyphs.forEach((g, i) => {
    if (!g.em) return;
    if (l.glyphs[i - 1]?.em) out.at(-1)[1] = g.x0 + g.w; else out.push([g.x0, g.x0 + g.w]);
  });
  return out;
}

function painter(ctx, spec, color, size, col, tone) {
  return (t, x, y) => {
    if (spec.stroke) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = spec.stroke.width * size;
      ctx.strokeStyle = col(spec.stroke.color, tone);
      ctx.strokeText(t, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(t, x, y);
  };
}
function drawLine(ctx, l, x, y, spec, color, emColor, size, col, tone) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (spec.stroke) for (const g of l.glyphs) if (!picking?.seen && wants(g, l)) { // 縁取りを先に全部引き、隣の字に縁がかぶらないようにする
    ctx.font = g.font; ctx.lineJoin = 'round';
    ctx.lineWidth = spec.stroke.width * size; ctx.strokeStyle = col(spec.stroke.color, tone);
    ctx.strokeText(g.t, x + g.x + g.dx, y + g.dy);
  }
  for (const g of l.glyphs) if (wants(g, l)) { ctx.font = g.font; ctx.fillStyle = g.em ? emColor : color; ctx.fillText(g.t, x + g.x + g.dx, y + g.dy); }
}

/** 価格: 数字を大きく、円・税込を小さく */
function buildPrice(spec, env, k) {
  const { ctx, ts, u, col, tone, job } = env;
  const p = job.price;
  const size = spec.size * u * k;
  const color = col(spec.color ?? 'auto', tone);
  const subColor = col(spec.subColor ?? spec.color ?? 'auto', tone);
  const bodyFont = spec.unitFont ?? spec.font;
  const line = (t, s, font = bodyFont) => ts.layoutLine(parseMarkup(t ?? ''), { font, size: s, tracking: 0 });
  const val = ts.layoutLine(parseMarkup(p.value), { font: spec.font, size, ...spacingOf(spec) });
  const capH = size * 0.74;
  const unit = line(p.unit ?? '円', size * 0.36);
  const note = p.note ? line(p.note, Math.max(size * 0.17, 20 * u)) : null;
  const small = Math.max(size * 0.23, 24 * u);
  const label = p.label ? line(p.label, small) : null;
  const was = p.was ? line(p.was, small) : null;
  const gap = size * 0.06;
  const topW = (label?.width ?? 0) + (label && was ? small * 0.6 : 0) + (was?.width ?? 0);
  const topH = topW ? small * 1.35 : 0;
  const mainW = val.width + gap + Math.max(unit.width, note?.width ?? 0);
  // コンマは下に出るので、その分も場所を取る
  const w = Math.max(topW, mainW), h = topH + capH + size * (/[,，]/.test(p.value) ? 0.2 : 0.04);
  return {
    w, h, keys: ['price'],
    draw(x, y, marks) {
      const put = (l, lx, ly, c) => drawLine(ctx, l, lx, ly, {}, c, c, size, col, tone);
      let tx = x;
      if (label) { put(label, tx, y + small * 0.88, subColor); tx += label.width + small * 0.6; }
      if (was) {
        put(was, tx, y + small * 0.88, subColor);
        ctx.fillStyle = subColor;
        ctx.fillRect(tx - small * 0.1, y + small * 0.5, was.width + small * 0.2, Math.max(2, small * 0.08));
      }
      const base = y + topH + capH;
      put(val, x, base, color);
      put(unit, x + val.width + gap, base, color);
      if (note) put(note, x + val.width + gap, base - size * 0.42, subColor);
      marks.push({ key: 'price', x, y: y + topH, w: mainW, h: capH, color, size });
      if (topW) marks.push({ key: 'price', x, y, w: topW, h: small, color: subColor, size: small });
    },
  };
}

function buildCta(spec, env, k, maxW) {
  const { ctx, ts, u, col, tone, job } = env;
  const size = spec.size * u * k;
  const l = ts.layoutLine(parseMarkup(job.cta), lineSpec(spec, size));
  const line = spec.shape === 'underline';
  const arrow = spec.arrow === false ? 0 : size * 0.9;
  const px = line ? 0 : size * (spec.padX ?? 1.2), py = size * (line ? 0.25 : spec.padY ?? 0.72);
  const w = px * 2 + l.width + (arrow ? arrow + size * 0.45 : 0), h = size + py * 2;
  const color = col(spec.color ?? 'auto', tone), bg = line ? null : col(spec.bg, tone);
  return {
    w, h, keys: ['cta'], broken: w > maxW,
    draw(x, y, marks) {
      if (bg) { ctx.fillStyle = bg; roundRect(ctx, x, y, w, h, spec.shape === 'pill' ? h / 2 : (spec.radius ?? 0) * u); ctx.fill(); }
      else { ctx.fillStyle = color; ctx.fillRect(x, y + h - size * 0.06, w, size * 0.06); }
      drawLine(ctx, l, x + px, y + py + size * 0.88, spec, color, color, size, col, tone);
      if (arrow) {
        const ax = x + w - px, ay = y + h / 2 - (line ? size * 0.02 : 0), a = size * 0.24;
        ctx.strokeStyle = color; ctx.lineWidth = size * 0.1; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(ax - arrow, ay); ctx.lineTo(ax, ay); ctx.moveTo(ax - a, ay - a); ctx.lineTo(ax, ay); ctx.lineTo(ax - a, ay + a); ctx.stroke();
      }
      marks.push({ key: 'cta', x: x + px, y: y + py, w: l.width, h: size, color, size, bg });
    },
  };
}

/** 特長の並び。入りきらなければ折り返す */
function buildPoints(spec, env, k, maxW) {
  const { ctx, ts, u, col, tone, job } = env;
  const size = spec.size * u * k, gap = size * 0.5;
  const px = spec.bg || spec.border ? size * 0.7 : 0, py = px ? size * 0.42 : 0;
  const color = col(spec.color ?? 'auto', tone);
  const check = spec.check ? size * 1.15 : 0;
  const cells = [].concat(job.points).map((t) => { const l = ts.layoutLine(parseMarkup(t), lineSpec(spec, size)); return { l, w: l.width + px * 2 + check }; });
  const ch = size + py * 2;
  const rows = [[]];
  let rw = 0, w = 0;
  for (const c of cells) {
    if (rows[rows.length - 1].length && (spec.stack || rw + gap + c.w > maxW)) { rows.push([]); rw = 0; }
    c.x = rw ? rw + gap : 0; rw = c.x + c.w; w = Math.max(w, rw);
    rows[rows.length - 1].push(c);
  }
  const h = rows.length * ch + (rows.length - 1) * gap;
  return {
    w, h, keys: ['points'], broken: w > maxW,
    draw(x, y, marks) {
      rows.forEach((r, i) => {
        const y0 = y + i * (ch + gap);
        const last = r[r.length - 1];
        const align = spec.align ?? env.align;
        const dx = align === 'center' ? (w - last.x - last.w) / 2 : align === 'right' ? w - last.x - last.w : 0;
        for (const c of r) {
          const cx = x + c.x + dx;
          roundRect(ctx, cx, y0, c.w, ch, (spec.radius ?? 0) * u);
          if (spec.bg) { ctx.fillStyle = col(spec.bg, tone); ctx.fill(); }
          if (spec.border) { ctx.strokeStyle = col(spec.border, tone); ctx.lineWidth = Math.max(2, size * 0.07); ctx.stroke(); }
          if (check) {
            ctx.strokeStyle = col(spec.check, tone); ctx.lineWidth = size * 0.16; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            const kx = cx + px, ky = y0 + ch / 2;
            ctx.beginPath(); ctx.moveTo(kx + size * 0.05, ky); ctx.lineTo(kx + size * 0.32, ky + size * 0.27); ctx.lineTo(kx + size * 0.82, ky - size * 0.3); ctx.stroke();
          }
          drawLine(ctx, c.l, cx + px + check, y0 + py + size * 0.88, spec, color, color, size, col, tone);
          marks.push({ key: 'points', x: cx + px + check, y: y0 + py, w: c.l.width, h: size, color, size, bg: spec.bg ? col(spec.bg, tone) : null });
        }
      });
    },
  };
}

function drawBadge(env, spec, src) {
  const { ctx, ts, u, W, H, col } = env;
  const r = ((spec.size ?? 220) * (spec.shrink ?? 1) * u) / 2, cx = spec.at[0] * W, cy = spec.at[1] * H;
  const color = col(spec.color), bg = col(spec.bg);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((spec.rotate ?? 0) * Math.PI) / 180);
  ctx.fillStyle = bg;
  ctx.beginPath();
  if (spec.shape === 'burst') {
    const n = spec.points ?? 20;
    for (let i = 0; i < n * 2; i++) { const a = (i * Math.PI) / n, q = i % 2 ? r * 0.88 : r; ctx.lineTo(Math.cos(a) * q, Math.sin(a) * q); }
    ctx.closePath();
  } else if (spec.shape === 'square') ctx.rect(-r, -r, r * 2, r * 2);
  else ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  if (spec.ring) { ctx.strokeStyle = col(spec.ring); ctx.lineWidth = r * 0.025; ctx.beginPath(); ctx.arc(0, 0, r * 0.91, 0, Math.PI * 2); ctx.stroke(); }
  // *強調* のある行を大きくし、全体が内側に収まる最大の大きさにする
  const rows = splitLines(parseMarkup(src));
  const lay = (s) => rows.map((c) => ts.layoutLine(c, { font: spec.font, size: s, ...spacingOf(spec), emScale: spec.emphasisScale ?? 2, emFont: spec.emphasisFont }));
  const inkH = (l) => l.size * 0.8;
  const lim = r * (spec.shape === 'square' ? 1.1 : 0.84);
  let s = r, ls;
  for (; s > 6; s *= 0.96) {
    ls = lay(s);
    const total = ls.reduce((a, l) => a + inkH(l), 0) + (ls.length - 1) * s * 0.3;
    let y = -total / 2, ok = s <= r * 0.42;
    for (const l of ls) { const e = Math.max(Math.abs(y), Math.abs(y + inkH(l))); if (Math.hypot(l.width / 2, e) > lim) ok = false; y += inkH(l) + s * 0.3; }
    if (ok) break;
  }
  let y = -(ls.reduce((a, l) => a + inkH(l), 0) + (ls.length - 1) * s * 0.3) / 2;
  for (const l of ls) { drawLine(ctx, l, -l.width / 2, y + inkH(l) * 0.96, spec, color, color, s, col); y += inkH(l) + s * 0.3; }
  ctx.restore();
  if (s < 17 * u) env.warn('small_text', 'バッジの文字が多く、小さくなっています。3行・各6文字くらいまでが目安です');
  return { x: cx, y: cy, r };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  r = Math.min(r, w / 2, h / 2);
  if (r > 0) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}

// ---------- 配置の変形
function mirror(l) {
  const m = structuredClone(l);
  const fx = (r) => [1 - r[0] - r[2], r[1], r[2], r[3]];
  const swap = { left: 'right', right: 'left' };
  if (m.photo?.rect) m.photo.rect = fx(m.photo.rect);
  if (m.photo?.subjectAt) m.photo.subjectAt[0] = 1 - m.photo.subjectAt[0];
  if (m.product) { m.product.at[0] = 1 - m.product.at[0]; m.product.rotate = -(m.product.rotate ?? 0); }
  for (const s of m.shapes ?? []) { if (s.at) s.at[0] = 1 - s.at[0]; if (s.rect) s.rect = fx(s.rect); if (swap[s.dir]) s.dir = swap[s.dir]; if (s.type === 'slant') s.depth = -(s.depth ?? 60); }
  for (const g of m.groups) { g.rect = fx(g.rect); g.align = swap[g.align ?? 'left'] ?? g.align; if (swap[g.scrim]) g.scrim = swap[g.scrim]; }
  if (m.badge) m.badge.at[0] = 1 - m.badge.at[0];
  return m;
}

/** ストーリーズ用の配置を、下35%を空けるリール用に縮める */
function squeezeForReel(l) {
  const f = (y) => (y <= 0.14 || y >= 0.97 ? y : 0.14 + (y - 0.14) * (0.51 / 0.66));
  const fr = (r) => { const a = f(r[1]), b = f(r[1] + r[3]); return [r[0], a, r[2], b - a]; };
  if (l.photo?.rect) l.photo.rect = fr(l.photo.rect);
  if (l.product) { l.product.at[1] = f(l.product.at[1]); l.product.height *= 0.77; }
  for (const s of l.shapes ?? []) { if (s.at) { s.at[1] = f(s.at[1]); s.size *= 0.8; } if (s.rect) s.rect = fr(s.rect); }
  for (const g of l.groups) g.rect = fr(g.rect);
  if (l.badge) { l.badge.at[1] = f(l.badge.at[1]); l.badge.shrink = 0.8; }
  return l;
}

export const absFrom = (base, p) => (p && !p.startsWith('/') ? resolve(dirname(base), p) : p);
