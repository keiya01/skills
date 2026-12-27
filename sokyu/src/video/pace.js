// シミュレータの録画の間を詰める。操作の道具は1回ごとに1〜2秒待つので、画面が変わったコマを手がかりに並べ直す
import { Clip } from './ffmpeg.js';

/** 1コマごとに、画面が変わったかを調べる。点滅するカーソルだけの変化は数えない */
export async function watch(path, info, scale) {
  const w = Math.round(info.width / scale), h = Math.round(info.height / scale), clip = new Clip(path, info, { fps: 60, width: w, height: h, filters: '' }), changed = [false];
  try {
    let old = null;
    for (let i = 0; i < clip.length; i++) {
      const c = await clip.at(i), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      if (old) {
        let n = 0, l = c.width, r = -1, t = -1, b = 0;
        const moved = (p) => Math.abs(d[p] - old[p]) > 14 || Math.abs(d[p - 1] - old[p - 1]) > 24 || Math.abs(d[p + 1] - old[p + 1]) > 24, up = c.width * 4;
        // 圧縮で出る点や細い線のノイズは数えない。左と上の画素も変わったところだけを数える
        for (let p = 1, k = 0; p < d.length; p += 4, k++) if (moved(p) && k % c.width && p > up && moved(p - 4) && moved(p - up)) { const x = k % c.width, y = (k / c.width) | 0; n++; if (x < l) l = x; if (x > r) r = x; if (t < 0) t = y; b = y; }
        const caret = r - l < 5 && b - t < 45;
        changed.push(n > 3 && !caret);
      }
      old = d;
    }
  } finally { clip.close(); }
  return changed;
}

/**
 * jobs: 操作の一覧 {kind, start(秒), then, …}。changed: 録画のコマごとの変化。from: 録画の1秒のコマ数、fps: 書き出す1秒のコマ数
 * frames に、書き出すコマの順で録画のコマの番号を入れて返す
 */
export function arrange(jobs, changed, { from = 60, fps = 30 } = {}) {
  const frames = [], taps = [], keys = [], warnings = [], last = changed.length - 1, stride = from / fps, now = () => +(frames.length / fps).toFixed(3);
  const clamp = (i) => Math.max(0, Math.min(last, Math.round(i))), index = (t) => clamp(t * from);
  const hold = (i, s) => { for (let k = Math.round(s * fps); k > 0; k--) frames.push(clamp(i)); };
  const play = (a, b) => { for (let i = a; i < b; i += stride) frames.push(clamp(i)); };
  const runs = (a, b) => { // 変化が続いている区間。0.12秒より短い切れ目はつなぐ
    const out = [];
    for (let i = a; i < b; i++) if (changed[i]) { const q = out.at(-1); if (q && i - q[1] <= 0.12 * from) q[1] = i; else out.push([i, i]); }
    return out;
  };
  /** 変化のある区間だけを流し、間の止まった時間は短くする */
  const act = (list, end, gap = 0.15) => {
    list.forEach(([a, b], k) => {
      if (k) hold(list[k - 1][1] + 1, Math.min(gap, (a - list[k - 1][1]) / from));
      play(a, Math.min(b + 1, a + 2.5 * from, end)); // 動き続ける画面で、待ち時間がそのまま残らないようにする
    });
  };
  const work = jobs.filter((j) => j.kind !== 'rest' && j.kind !== 'lead');
  const ends = work.map((j, i) => (i + 1 < work.length ? index(work[i + 1].start) : last + 1));
  work.forEach((j, i) => {
    const a = index(j.start), end = Math.max(a + 1, ends[i]), list = runs(a, end), name = `steps[${j.step}]`;
    if (!frames.length && j.kind !== 'wait') hold(a - 1, 0.8); // 最初の画面を見せる
    if (j.kind === 'wait') return play(a, a + j.length * from);
    if (j.kind === 'key') {
      const said = keys.at(-1), t = said && work[i - 1].kind === 'key' && work[i - 1].step === j.step ? said.due : frames.length / fps + 0.15;
      if (!said || said.due === undefined || work[i - 1].kind !== 'key' || work[i - 1].step !== j.step) hold(frames.at(-1), 0.15);
      if (!list.length) warnings.push({ code: 'no_change', message: `${name}: 「${j.char}」を入力しても、画面が変わりませんでした` });
      const shown = list.length ? clamp(Math.min(list.at(-1)[1] + 1, end - 1)) : end - 1;
      keys.push({ at: now(), shown: list.length > 0, due: t + j.each });
      while (frames.length < Math.max(1, Math.round((t + j.each) * fps))) frames.push(shown);
      const more = work[i + 1]?.kind === 'key' && work[i + 1].step === j.step;
      if (!more) hold(shown, j.then ?? 0.35);
      return;
    }
    if (j.kind === 'waitFor') { act(list.slice(-1), end); return hold(end - 1, j.then ?? 0.2); }
    if (!list.length) warnings.push({ code: 'no_change', message: `${name}: 操作しても、画面が変わりませんでした` });
    const first = list.length ? list[0][0] : a;
    if (j.kind !== 'swipe') { hold(first - 1, 0.133); taps.push({ at: now(), x: j.x, y: j.y, target: j.target, sound: j.sound }); }
    const began = frames.length;
    act(list, end, j.then ?? undefined); // then を書いた操作は、その長さまで実際の間を残す
    hold(list.length ? list.at(-1)[1] + 1 : first, Math.max(0.1, (j.then ?? 0.6) - (frames.length - began) / fps));
  });
  return { frames, taps, keys: keys.filter((k) => k.shown).map((k) => k.at), warnings };
}
