// safe: 文字を置いてよい範囲の余白 [上, 右, 下, 左](画像サイズに対する割合)
export const FORMATS = {
  feed: { size: [1080, 1350], safe: [0, 0, 0, 0], note: 'Instagram フィード 4:5' },
  square: { size: [1080, 1080], safe: [0, 0, 0, 0], note: 'Instagram 正方形 1:1' },
  story: { size: [1080, 1920], safe: [0.14, 0.06, 0.2, 0.06], note: 'Instagram ストーリーズ 9:16' },
  reel: { size: [1080, 1920], safe: [0.14, 0.06, 0.35, 0.06], note: 'リール広告 9:16(下35%を空ける)' },
  ogp: { size: [1200, 630], safe: [0, 0, 0, 0], note: 'OGP / 横長バナー' },
  rect: { size: [600, 500], safe: [0, 0, 0, 0], note: 'レクタングル 300x250 の2倍' },
};

export function resolveFormat(name) {
  if (Object.hasOwn(FORMATS, name)) return { name, ...FORMATS[name] };
  const m = /^(\d+)x(\d+)$/.exec(name);
  if (!m) throw new Error(`format "${name}" はありません。${Object.keys(FORMATS).join(' / ')} か 1200x400 の形で指定してください`);
  const size = [+m[1], +m[2]];
  if (Math.min(...size) < 200 || Math.max(...size) > 6000) throw new Error('サイズは各辺 200〜6000px にしてください');
  if (size[0] / size[1] > 2.6 || size[0] / size[1] < 0.4) throw new Error('縦横比は 0.4〜2.6 に対応しています');
  return { name, size, safe: [0, 0, 0, 0] };
}

// 縦横比ごとに、スタイルJSONの layouts から近いものを選ぶ
export function pickLayout(layouts, fmt) {
  const [w, h] = fmt.size;
  const r = w / h;
  const chain =
    fmt.name === 'reel' ? ['reel', 'story', 'tall']
    : r < 0.65 ? ['story', 'tall']
    : r < 0.95 ? ['tall', 'square']
    : r < 1.3 ? ['square', 'tall']
    : ['wide', 'square'];
  for (const k of chain) if (layouts[k]) return { key: k, layout: layouts[k] };
  const k = Object.keys(layouts)[0];
  return { key: k, layout: layouts[k] };
}
