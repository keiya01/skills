// プロパティテストで使う入力の作り方。失敗すると、最も小さい反例と seed が表示される
// 同じ失敗の再現: FC_SEED=<seed> npm test / 回数を増やす: FC_SCALE=10 npm test
import fc from 'fast-check';

const scale = Number(process.env.FC_SCALE ?? 1);
fc.configureGlobal({ includeErrorInReport: true, ...(process.env.FC_SEED && { seed: Number(process.env.FC_SEED) }) });
export const runs = (n) => ({ numRuns: Math.max(1, Math.round(n * scale)) });

export const FONTS = ['ShipporiMincho-ExtraBold', 'ZenKakuGothicNew-Black', 'ZenMaruGothic-Black', 'DelaGothicOne-Regular'];
export const METHODS = ['none', 'metrics', 'proportional', 'tsume', 'optical'];

const KANA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだでどばびぶべぼ';
const KATA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワンガギグゲゴザジズゼゾ';
const KANJI = '春夏秋冬朝昼夜店新作限定焼本場家族旅行海山川空花茶日月年円人気大小';
const pick = (s) => fc.constantFrom(...Array.from(s));

export const wide = fc.oneof(pick(KANA), pick(KATA), pick(KANJI)); // 約物でない和文の1文字
export const punct = pick('、。「」（）・！？');
export const small = pick('っゃゅょッャュョー');
export const latin = fc.constantFrom('A', 'SALE', 'New', '30', '2026', 'Cafe', '%'.replace('%', 'OFF'));
export const join = (arb, min, max) => fc.array(arb, { minLength: min, maxLength: max }).map((a) => a.join(''));
export const plainText = (min = 1, max = 12) => join(wide, min, max);
export const anyText = (min = 1, max = 24) => join(fc.oneof({ arbitrary: wide, weight: 8 }, { arbitrary: punct, weight: 1 }, { arbitrary: small, weight: 1 }, { arbitrary: latin, weight: 1 }, { arbitrary: fc.constant(' '), weight: 1 }), min, max);
export const hex = fc.tuple(fc.nat(255), fc.nat(255), fc.nat(255)).map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''));
export const real = (min, max) => fc.double({ min, max, noNaN: true });
export { fc };
