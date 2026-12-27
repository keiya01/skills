// 部品(x-*)で書いたページを、1つのHTMLファイルにする。部品の使い方は references/components.md
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: opt, positionals: [input] } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string', default: '.' }, out: { type: 'string' }, css: { type: 'string' } },
});
if (!input || !opt.out) fail('使い方: node build.mjs page.html --root <リポジトリ> --out <出力.html> [--css <追加.css>]');
if (resolve(input) === resolve(opt.out)) fail('--out が入力と同じファイルです');
const { bundledLanguages, bundledLanguagesAlias, codeToTokens } = await import('shiki').catch(() => fail(`先に実行してください: npm install --prefix ${dirname(fileURLToPath(import.meta.url))}`));

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const THEME = 'github-dark-default', PLAIN = '#e6edf3';
// 決まった見出しは、ページの <html lang> に合わせる。日本語以外は英語にする
const LABELS = {
  ja: { why: 'なぜ作ったか', what: '何ができるか', how: 'どう作ったか', test: 'どう確かめたか', review: 'レビューで見てほしい所', idea: '考え方', related: '関係するファイル', lines: '行', file: 'ファイル', count: '行数', role: '役割', use: '機能', features: '機能ごとの説明', reference: '資料', toc: '目次' },
  en: { why: 'Why it was made', what: 'What it does', how: 'How it works', test: 'How it was checked', review: 'What to review', idea: 'The idea', related: 'Related files', lines: ' lines', file: 'File', count: 'Lines', role: 'Role', use: 'Feature', features: 'Features', reference: 'Reference', toc: 'Contents' },
};
const PARTS = ['why', 'what', 'how', 'test', 'review'];

function fail(message) { console.error(`エラー: ${message}`); process.exit(1); }
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** 属性の文字。`…` はコードとして表示する */
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const slug = (f) => f.replace(/[^\p{L}\p{N}]+/gu, '-');

// ---------- コード
const texts = new Map(), colors = new Map(), painted = new Map();
function lines(file) {
  if (!texts.has(file)) {
    const path = join(opt.root, file);
    if (!existsSync(path)) fail(`ファイルがありません: ${path}`);
    texts.set(file, readFileSync(path, 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'));
  }
  return texts.get(file);
}
async function paint(text, lang) {
  if (!(lang in bundledLanguages || lang in bundledLanguagesAlias)) lang = 'text';
  const { tokens } = await codeToTokens(text, { lang, theme: THEME });
  return tokens.map((line) => line.map((t) => [t.content, (t.color ?? PLAIN).toLowerCase()]));
}
async function paintFile(file) {
  if (!painted.has(file)) painted.set(file, await paint(lines(file).join('\n'), extname(file).slice(1)));
  return painted.get(file);
}
function row(tokens, skip = 0) {
  let html = '';
  for (let [text, color] of tokens) {
    const cut = Math.min(skip, text.length);
    text = text.slice(cut); skip -= cut;
    if (!text) continue;
    if (color === PLAIN || !text.trim()) { html += esc(text); continue; }
    if (!colors.has(color)) colors.set(color, `k${colors.size}`);
    html += `<i class="${colors.get(color)}">${esc(text)}</i>`;
  }
  return html;
}
/** 番号付きの行。行番号を固定するため、すべての行を1つの箱に入れる */
async function numbered(file, from, count, ids) {
  const all = await paintFile(file), text = lines(file).slice(from, from + count);
  const indent = Math.min(...text.filter((l) => l.trim()).map((l) => l.search(/\S/)), 99);
  const body = text.map((_, i) => `<span data-n="${from + i + 1}"${ids ? ` id="L-${slug(file)}-${from + i + 1}"` : ''}>${row(all[from + i], indent)}</span>`);
  return `<pre tabindex="0"><div>${body.join('')}</div></pre>`;
}
const FUNCTION = [/^\s{0,2}(?:export\s+)?(?:default\s+)?(?:pub\s+)?(?:async\s+)?(?:function\*?|class|def|func|fn)\s+(\w+)/, /^(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s*)?\(/];
/** 関数の一覧。直前のコメントの1行目を説明にする */
function functions(file) {
  const src = lines(file), items = [];
  src.forEach((line, i) => {
    const name = FUNCTION.map((r) => r.exec(line)?.[1]).find(Boolean);
    if (!name) return;
    let at = i - 1;
    if (src[at]?.trim() === '*/') while (at > 0 && !src[at].trim().startsWith('/**')) at--;
    const one = /^\s*\/\*\*\s*(.*?)\s*(?:\*\/)?$/.exec(src[at] ?? '');
    const note = one ? one[1] || src[at + 1].trim().replace(/^\*\s*/, '') : '';
    items.push(`<li><a href="#L-${slug(file)}-${i + 1}"><code>${name}</code></a> ${esc(note.startsWith('@') ? '' : note)}</li>`);
  });
  return items.length ? `<ul class="functions">${items.join('')}</ul>` : '';
}
/** "src/*.js README.md" をファイルの一覧にする。* は1つのフォルダの中だけに効く */
function expand(patterns) {
  return [...new Set(patterns.trim().split(/\s+/).flatMap((p) => {
    if (!basename(p).includes('*')) return [p];
    const dir = dirname(p), re = new RegExp(`^${basename(p).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    const hit = readdirSync(join(opt.root, dir)).filter((f) => re.test(f)).sort().map((f) => (dir === '.' ? f : `${dir}/${f}`));
    return hit.length ? hit : fail(`一致するファイルがありません: ${p}`);
  }))];
}

// ---------- 部品
let page = readFileSync(input, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const label = /<html[^>]*\slang=["']?ja\b/i.test(page) ? LABELS.ja : LABELS.en;
const base = dirname(resolve(input));
const sources = [...page.matchAll(/<x-source\s+files="([^"]+)"/g)].flatMap((m) => expand(m[1]));
const link = (file, label = file) => (sources.includes(file) ? `<a href="#f-${slug(file)}"><code>${esc(label)}</code></a>` : `<code>${esc(label)}</code>`);
const toc = [], features = [], stack = [];
const top = (kind) => stack.findLast((s) => s.name === kind);
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
function image(src, alt) {
  const path = resolve(base, src), type = MIME[extname(src).toLowerCase()];
  if (!type) fail(`扱えない画像の形式です: ${src}`);
  if (!existsSync(path)) fail(`画像がありません: ${path}`);
  return `<img src="data:${type};base64,${readFileSync(path).toString('base64')}" alt="${esc(alt)}">`;
}
function part(name) {
  const feature = top('feature') ?? fail(`x-${name} は x-feature の中に書いてください`);
  const title = label[name], id = `f${feature.no}-${name}`;
  feature.parts.push(name);
  feature.entry.sub.push([id, title]);
  return `<h3 id="${id}">${title}</h3>`;
}
// 値は [使える属性, 開始タグの変換, 終了タグの変換]。終了タグの変換がないものは <x-名前 /> と書く
const COMPONENTS = {
  toc: [[], () => '\0toc\0'],
  section: [['title', 'id'], (a) => { toc.push({ id: a.id, title: a.title, sub: [] }); return `<section id="${a.id}"><h2>${inline(a.title)}</h2>`; }, () => '</section>'],
  feature: [['title'], (a, s) => {
    s.no = features.length + 1; s.parts = []; s.title = a.title;
    s.entry = { id: `f${s.no}`, title: a.title, sub: [], feature: s.no };
    features.push(s); toc.push(s.entry);
    return `<section class="feature" id="f${s.no}"><header><div class="no">${s.no}</div><h2>${inline(a.title)}</h2>`;
  }, () => '</section>'],
  lede: [[], () => '<p>', () => '</p></header>'],
  why: [[], () => part('why'), () => ''],
  what: [[], () => part('what'), () => ''],
  how: [['files'], (a) => `${part('how')}<div class="how"><p class="related">${label.related}: ${a.files.split(/\s+/).map((f) => link(f)).join(' ')}</p>`, () => '</div>'],
  test: [[], () => part('test'), () => ''],
  review: [[], () => `${part('review')}<div class="review">`, () => '</div>'],
  idea: [[], () => `<div class="idea"><b>${label.idea}</b>`, () => '</div>'],
  part: [['title'], (a) => `<div class="part"><h4>${inline(a.title)}</h4>`, () => '</div>'],
  code: [['file', 'find', 'lines'], async (a) => {
    const re = new RegExp(a.find), hit = lines(a.file).flatMap((l, i) => (re.test(l) ? [i] : []));
    if (hit.length !== 1) fail(`x-code の find は1行だけに一致させてください: ${a.file} /${a.find}/ は${hit.length}行に一致`);
    const count = Number(a.lines);
    if (!(count >= 1 && hit[0] + count <= lines(a.file).length)) fail(`x-code の lines が範囲の外です: ${a.file} ${a.lines}`);
    const name = `${esc(a.file)}:${hit[0] + 1}`;
    return `<div class="src">${sources.includes(a.file) ? `<a href="#L-${slug(a.file)}-${hit[0] + 1}">${name}</a>` : `<span>${name}</span>`}${await numbered(a.file, hit[0], count)}</div>`;
  }],
  figures: [['cols'], (a) => `<figure class="figures" style="--cols:${Number(a.cols)}">`, () => '</figure>'],
  figure: [['src', 'alt', 'label'], (a) => `<div>${image(a.src, a.alt)}<span>${inline(a.label)}</span></div>`],
  image: [['src', 'alt'], (a) => image(a.src, a.alt)],
  flow: [[], () => '<ol class="flow">', () => '</ol>'],
  step: [['title', 'files?', 'out', 'href?'], (a, s) => {
    s.tag = a.href ? 'a' : 'div'; s.out = a.out;
    return `<li><${s.tag} class="box"${a.href ? ` href="${esc(a.href)}"` : ''}><b>${inline(a.title)}</b>${(a.files ?? '').split(/\s+/).filter(Boolean).map((f) => `<code>${esc(f)}</code>`).join(' ')}`;
  }, (s) => `</${s.tag}><em>${esc(s.out)}</em></li>`],
  source: [['files'], async (a) => (await Promise.all(expand(a.files).map(async (f) => `<details class="source" id="f-${slug(f)}"><summary><code>${esc(f)}</code><span>${lines(f).length}${label.lines}</span></summary>${functions(f)}<div class="src">${await numbered(f, 0, lines(f).length, true)}</div></details>`))).join('')],
};
/** 中身をそのまま受け取る部品 */
const RAW = {
  text: [['title', 'lang?', 'data?'], async (a, body) => {
    const text = body.replace(/^\n|\s+$/g, '');
    const html = 'data' in a ? esc(text) : (await paint(text, a.lang ?? 'text')).map((l) => row(l)).join('\n');
    return `<div class="src${'data' in a ? ' data' : ''}"><span>${inline(a.title)}</span><pre tabindex="0">${html}</pre></div>`;
  }],
  files: [[], (_, body) => {
    const rows = body.trim().split('\n').map((l) => {
      const [name, note = '', use = ''] = l.trim().split('|').map((s) => s.trim());
      if (name.startsWith('#')) return `<tr class="dir"><td><b>${esc(name.slice(1).trim())}</b></td><td></td><td colspan="2">${inline(note)}</td></tr>`;
      const isFile = extname(name) && !name.includes('*');
      const refs = use.split(/\s+/).filter(Boolean).map((n) => `<a href="#f${n}">${n}</a>`).join(' ');
      return `<tr><td>${link(name)}</td><td class="num" data-unit="${label.lines}">${isFile ? lines(name).length : name.includes('*') ? expand(name).reduce((n, f) => n + lines(f).length, 0) : ''}</td><td>${inline(note)}</td><td class="use">${refs}</td></tr>`;
    });
    return `<table class="files"><thead><tr><th>${label.file}</th><th class="num">${label.count}</th><th>${label.role}</th><th>${label.use}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }],
};
function attributes(name, allowed, source) {
  const a = Object.fromEntries([...source.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], unesc(m[2] ?? '')]));
  const names = allowed.map((k) => k.replace('?', ''));
  for (const k of Object.keys(a)) if (!names.includes(k)) fail(`x-${name} に ${k} という属性はありません。使えるもの: ${names.join(', ') || 'なし'}`);
  for (const k of allowed) if (!k.endsWith('?') && !a[k]) fail(`x-${name} に ${k} を書いてください`);
  return a;
}

let html = '', last = 0;
const TAG = /<x-(text|files)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>([\s\S]*?)<\/x-\1>|<(\/?)x-([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>/g;
for (const m of page.matchAll(TAG)) {
  html += page.slice(last, m.index);
  last = m.index + m[0].length;
  if (m[1]) { html += await RAW[m[1]][1](attributes(m[1], RAW[m[1]][0], m[2]), m[3]); continue; }
  const [, , , , closing, name, attrs, self] = m, c = Object.hasOwn(COMPONENTS, name) ? COMPONENTS[name] : fail(`x-${name} という部品はありません。使えるもの: ${[...Object.keys(COMPONENTS), ...Object.keys(RAW)].join(', ')}`);
  if (closing) {
    const open = stack.pop();
    if (open?.name !== name) fail(`</x-${name}> に対応する開始タグがありません(開いているのは ${open ? `x-${open.name}` : 'なし'})`);
    html += c[2](open);
  } else {
    if (!!self === !!c[2]) fail(c[2] ? `x-${name} は </x-${name}> で閉じてください` : `x-${name} は <x-${name} … /> と書いてください`);
    const state = { name };
    html += await c[1](attributes(name, c[0], attrs), state);
    if (c[2]) stack.push(state);
  }
}
html += page.slice(last);

// ---------- 確認と仕上げ
if (stack.length) fail(`x-${stack.at(-1).name} が閉じられていません`);
if (/<\/?x-/.test(html.replace(/<pre[\s\S]*?<\/pre>/g, ''))) fail(`読み取れない部品があります: ${/<\/?x-[^>]{0,80}/.exec(html.replace(/<pre[\s\S]*?<\/pre>/g, ''))[0]}`);
for (const f of features) if (f.parts.join() !== PARTS.join()) fail(`「${f.title}」には ${PARTS.map((k) => `x-${k}`).join('、')} をこの順で1つずつ書いてください`);
// 目次: 節、番号付きの機能、残りの節の順
for (const t of toc) if (!t.feature) t.sub = [...(html.split(`<section id="${t.id}">`)[1]?.split('</section>')[0] ?? '').matchAll(/<h3 id="([^"]+)">(.*?)<\/h3>/g)].map((m) => [m[1], m[2]]);
const first = toc.findIndex((t) => t.feature), after = toc.findLastIndex((t) => t.feature);
const nav = toc.map((t, i) => `${i === first ? `<span class="group">${label.features}</span>` : first >= 0 && i === after + 1 ? `<span class="group">${label.reference}</span>` : ''}<a href="#${t.id}">${t.feature ? `${t.feature}. ` : ''}${inline(t.title)}</a>${t.sub.length ? `<div class="sub">${t.sub.map(([id, s]) => `<a href="#${id}">${s}</a>`).join('')}</div>` : ''}`).join('');
html = html.replace('\0toc\0', () => `<aside class="side"><details class="toc" open><summary>${label.toc}</summary><nav aria-label="${label.toc}">${nav}</nav></details></aside>`);

const css = [readFileSync(join(ASSETS, 'page.css'), 'utf8'), ...[...colors].map(([c, k]) => `pre .${k} { color: ${c} }`), opt.css ? readFileSync(opt.css, 'utf8') : ''].join('\n');
html = html.replace('</head>', () => `<style>\n${css}\n</style>\n</head>`).replace('</body>', () => `<script type="module">\n${readFileSync(join(ASSETS, 'page.js'), 'utf8')}</script>\n</body>`);
const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]), known = new Set(ids);
const twice = ids.find((id, i) => ids.indexOf(id) !== i && !id.startsWith('L-'));
if (twice) fail(`id が重複しています: ${twice}`);
const dead = [...html.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]).filter((id) => !known.has(id));
if (dead.length) fail(`リンク先がありません: ${[...new Set(dead)].map((d) => `#${d}`).join(', ')}`);
writeFileSync(opt.out, html);
console.log(`${opt.out}: ${Math.round(html.length / 1024)}KB、機能${features.length}個、引用${[...page.matchAll(/<x-code\s/g)].length}か所`);
