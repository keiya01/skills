# Style JSON

Lookup order: `styles/` next to the job file, `styles/` in the working directory, `~/.sokyu/styles/`, then bundled styles. With `extends`, include only the values that differ. Objects merge key by key; arrays (`groups`, `shapes`) are replaced whole. Unknown keys, fonts, and colors stop with an error.

```json
{
  "extends": "tokka",
  "label": "自社セール",
  "use_for": "自社ECのセール告知",
  "colors": { "accent": "#0B5FA5", "band": "#FFFFFF" },
  "text": { "headline": { "font": "ZenKakuGothicNew-Black", "size": 120 } }
}
```

Sizes are relative to image area: 1 unit is about 1.2px at 1080×1350.

- **colors**: Named `#RRGGBB` values. `ink` (dark text) and `paper` (background, light text) are required. Refer to colors by name. `auto` picks whichever of `ink` and `paper` contrasts more with the background. With `scrim`, it follows the photo's brightness, because the shade adds the contrast.
- **photo**: photo adjustments. See [Photo adjustments](#photo-adjustments).
- **text.\<element\>**: `font`, `size`, `color`, `tracking`, `lineHeight`, `align` (default: the group's `align`), `maxLines`.
  - `vertical: true`: vertical Japanese text. `stagger` lowers each following column by that many characters.
  - Letter spacing: see [Letter spacing](#letter-spacing).
  - `kana`: size of kana relative to kanji, e.g. `0.9` to make kanji stand out.
  - `band: {color, padX, padY, skew, gap, radius}`: a band behind each line. All values are multiples of the text size; `skew` is a multiple of the band height.
  - `stroke: {color, width}`: outline; width is a fraction of the text size.
  - `emphasis: {color, scale, marker: {color, height}, onLight}`: appearance of `*text*`. `onLight` takes the same keys and replaces the rest when the background is bright.
  - `cta` also takes `shape` (`pill`, `rect`, `underline`), `bg`, `radius`, `padX` and `padY` (space around the label, as multiples of the text size; defaults 1.2 and 0.72), and `arrow` (`false` removes the arrow); `points` takes `bg`, `border`, `check`, `stack`, `radius`; `price` takes `unitFont`, `subColor`.
- **badge**: `shape` (`circle`, `burst`, `square`), `bg`, `color`, `ring`, `size`, `rotate`, `emphasisScale`, `emphasisFont`.
- **layouts**: `tall`, `square`, `story`, `reel`, `wide`. In `story`, keep `groups` and badges within x 0.06–0.94 and y 0.14–0.80; in `reel`, y 0.14–0.65. Missing ones fall back to a similar shape. Rectangles are `[x, y, width, height]` in 0–1.
  - `photo`: `rect`, and `subjectAt` for where the subject should land.
  - `product`: places the cut-out subject instead of the photo. `at` (center), `height` (fraction of the image height), `rotate` (degrees), and `shadow` (one or a list of `{color, opacity, blur, x, y}`). Values above 1 or near an edge let the product run off the frame. `height` is measured on the cut-out product itself, without the photo's margins and before rotation. Requires `subject` in the job.
  - `shapes`: `rect`, `arc`, `slant`, `gradient`, `frame`, `circle` (`at`, `size`), `dots` (`size`, `gap`). All take `color` and `opacity` (0–1).
    - `rect`, `arc`, `slant`: solid areas inside `rect`; `radius` rounds a `rect`. `depth` is in the same units as text size (negative reverses it, default 60).
    - `arc`: the top edge is a curve. Positive `depth` bulges upward, negative sinks. `edge: "bottom"` curves the bottom edge instead.
    - `slant`: the top edge drops by `depth` on the left, so it rises to the right; negative rises to the left. `both: true` tilts the bottom edge the same way, making a band. For a steep diagonal in a wide image, extend `rect` far outside 0–1 and use a large `depth`.
    - `gradient`: `rect` filled with `color` fading to transparent. `dir` is the direction it fades toward: `down` is solid at the top, `up` (default) at the bottom, `right` at the left, `left` at the right. `opacity` is the solid end, default 0.7. Use it to darken or tint a sky behind text, with a color taken from the photo.
    - `with: ["price", "cta"]` draws the shape only when the job has one of those elements.
  - `text`, `badge`: changes to the style's `text` and `badge` for this layout only. They win over the style-wide values.
  - `groups`: elements stacked in `items` order; `{"row": [...]}` places them side by side. `gap`, `align` (`left`, `center`, `right`), `valign` (`top`, `middle`, `bottom`), and `justify: "between"` on a row control placement. Text shrinks to fit `rect`. `scrim` (`top`, `bottom`, `left`, `right`) shades the photo from that side until text is readable; its strength is automatic. For a fixed strength, use a `gradient` shape instead. `box` adds a solid panel.
  - `tone`: `light` (light text, dark shade) or `dark` (dark text, light shade) for a group's `auto` colors and `scrim`. By default it is chosen as described for `auto`, or, with `scrim`, from a fixed text color. Set it to keep, for example, white text on an orange panel.
  - A group with `layer: "back"` is drawn behind the product.
  - `badge.at`: badge center, required to show a badge.
  - `mirror: true`: allow automatic left-right swapping toward the calmer side.

## Letter spacing

Set these on any `text.<element>` or `badge`. They layer like CSS: a base method, punctuation, mixed scripts, uniform tracking, then manual pairs. Values are fractions of the text size.

| Key | CSS counterpart | Values |
|---|---|---|
| `kerning` | `font-kerning`, `font-feature-settings: "palt"` | Base method, see below. Default `tsume` |
| `kerningAmount` | none | 0–1, how far to move from full-width toward the method. Default 1, or 0.55 for `tsume`. Lower it when text looks cramped |
| `punctuation` | `text-spacing-trim` | `all` (default): trims the space around 、。「」. `adjacent`: only between consecutive marks. `none`: full-width; the default for `none` and `metrics` |
| `autospace` | `text-autospace` | Gap between Japanese and Latin letters or digits. Default 0.12; with `optical`, measured from the outlines |
| `tracking` | `letter-spacing` | Added evenly to every gap |
| `pairs` | none | Added to the automatic gap between two characters, e.g. `{"くわ": 0.03, "ャイ": -0.02}`. The rest of the line moves along |
| `nudge` | `position: relative` | Moves one character by `[x, y]` from its automatic position, e.g. `{"ャ": [0, -0.05]}`. Other characters stay |

In `pairs` and `nudge`, add `#2` to pick only the second occurrence in a line: `"くわ#2"`.

| `kerning` | Name in design tools | Result |
|---|---|---|
| `none` | ベタ組み | Full-width boxes |
| `metrics` | メトリクスカーニング | Full-width boxes plus the font's own pair adjustments (`kern`). The bundled fonts have these for Latin only, so Japanese looks the same as `none` |
| `proportional` | プロポーショナルメトリクス | The font's per-character widths (`palt`) plus `kern`. Only Shippori Mincho has them, horizontally; otherwise falls back to `tsume` |
| `optical` | オプティカルカーニング | Evens out the visible space between outlines. Tight; for large headlines |
| `tsume` | 文字ツメ | Trims each character's side space by a ratio. Relaxed; for small text |

Look at the rendered text enlarged. If the whole line is tight or loose, change `kerningAmount` or `tracking`; if one spot is off, use `pairs`. For a single job, put them in `overrides`, e.g. `{"text": {"headline": {"pairs": {"チャ": -0.03}}}}`.

## Photo adjustments

Set `photo` in a style, or in `job.json` to override the style key by key. The original file is never changed.

```json
"photo": {
  "temperature": 0.2, "highlights": -0.4, "shadows": 0.3,
  "curve": [[0.25, 0.2], [0.75, 0.82]],
  "sharpen": 0.3, "vignette": 0.3,
  "areas": [{ "rect": [0.3, 0.4, 0.4, 0.4], "brightness": 1.2 }]
}
```

| Key | Range | Effect |
|---|---|---|
| `brightness`, `contrast`, `saturate` | 0–3, 1 = unchanged | Overall tone and color |
| `temperature` | -1–1, 0 = unchanged | Positive is warmer, negative is cooler |
| `highlights`, `shadows` | -1–1, 0 = unchanged | Brighten or darken only the bright or dark tones. Clipped white or black cannot be recovered |
| `curve` | Points `[input, output]` in 0–1 | Tone curve through the points; ends default to `[0, 0]` and `[1, 1]` |
| `sharpen`, `blur`, `vignette` | 0–1, 0 = off | Sharpen, blur the whole photo, darken the edges |
| `areas` | Array | Local brightness. `rect` is `[x, y, width, height]` in 0–1 of the original photo, so it stays on the same subject in every format. `brightness` is 0–3; `shape` is `ellipse` (default) or `rect`; `feather` is the soft edge, 0–1 (default 0.5) |
| `tint` | `{color, mode, opacity}` | Color overlay. `mode` is a blend mode such as `multiply` (default) or `screen` |

Start within ±0.3 and compare with the original.

## Fonts

List fonts with `sokyu fonts`. Add `.ttf` or `.otf` files to `~/.sokyu/fonts/` and refer to them by file name without the extension.
