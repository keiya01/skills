// 見た目の1文字(濁点つきの字、異体字、絵文字の組など)ごとに分ける
const seg = new Intl.Segmenter('ja', { granularity: 'grapheme' });
export const graphemes = (s) => (/^[\u0020-\u007e\u3041-\u3096\u30a1-\u30fc\u4e00-\u9fff]*$/.test(s) ? Array.from(s) : Array.from(seg.segment(s), (x) => x.segment));
