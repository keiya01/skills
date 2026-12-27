---
name: sokyu
description: Overlay headlines, prices, badges, and CTAs on existing photos or video clips to make banners, Instagram images, reels, slideshows, and app promo videos with a local CLI. Use for requests such as "バナーを作って", "この写真に文字を載せて", "インスタ用にして", "動画に文字を入れて", "スライドショーにして", or "アプリの紹介動画を作って". Not for generating new images or footage.
---

# sokyu

Compose promotional images from the user's photo with the bundled CLI. It never generates or repaints photo content, and rendering is fully local.

## Run the CLI

Run `node <this skill directory>/bin/sokyu.js <command>`, shown below as `sokyu`. If `node_modules` is missing in this directory, run `npm ci` there once (Node.js 20+; needs network). Write outputs to the user's working directory, not this one.

## Workflow

Show references and get the user's approval first, then make the image. Do not start phase 2, including `job.json` and rendering, until the user has approved a direction in reply to the references. Silence, your own recommendation, or another agent's approval does not count. If the user cannot answer now, stop after showing the references.

Skip the approval only for small edits to an existing image, when the user supplied the reference to follow, or when the user explicitly says to proceed without checking.

### 1. Agree on the image

1. Open the photo and look at it. Restate who the image is for and what they should do.
2. Find about three references that take clearly different directions. Check the user's past work and brand first, then search the web, including banner galleries such as design-library.jp and banner-hiroba.com.
3. Look at the images themselves, not page text or titles. Open the gallery in a browser tool and take screenshots; several banners on one screen are easier to compare. Try one page first. If no tool can show images, tell the user before making anything, and ask for one or two examples they like. Render rough drafts for comparison only if they agree. Never describe a reference you have not seen.
4. Show each reference with its link, what to borrow (product size and angle, headline size, color contrast, overlap), and how it would apply to this photo. Recommend one. Ask which to follow, what to change, and for any missing facts, in at most three questions. **Stop here and wait for the answer.** If none is approved, find new references and show them again.
5. After approval, write `brief.md` next to the photo from the approved reference and answers, show it, and continue to phase 2. Ask again only if it contains something the user has not agreed to, such as new copy claims or a different direction.

```markdown
# <title>
- Goal: audience, and what they should do
- Output: where it is posted, sizes
- Message: the single strongest point
- Copy: headline, supporting text, facts provided by the user
- Look: approved reference link, what to borrow, closest sokyu style
- Avoid:
```

Write the brief in the user's language. Borrow only direction, such as layout, color mood, and type weight. Do not copy a reference's design as a whole or use its images, logos, or copy.

### 2. Make it

1. Write a tight box around what text must not cover (product, face, logo) as `subject: [x, y, width, height]` in 0–1. The CLI uses it to center the crop, cut out the subject, and warn about overlaps; without it, overlaps are not checked. Run `sokyu inspect photo.jpg` for calm areas and colors.
2. Look at the photo and decide whether it needs correction: too dark or too bright, flat, a color cast (yellow indoor light, blue shade), blocked shadows, blown highlights, or dull color for the message. If so, set `photo` values, starting within ±0.3 or with `"auto": true`, render, and compare with the original. If not, leave the photo as is. Do not correct away an intended mood, and do not shift a product's real color. State the decision and reason in one line when showing the result.
3. Run `sokyu styles` and choose the style closest to the brief by `use_for` and `needs`. Prefer the user's own style when one exists. If none fits, make one (see [Custom styles](#custom-styles)).
4. Write `job.json` from the brief, then run `sokyu render job.json -o out/`.
5. Open every rendered image and read `warnings` and `notes`. Compare it with the brief and side by side with the chosen reference: is the product as large, the headline as strong, the contrast as clear? Check by eye that nothing covers a face, the product name, or a logo; the CLI measures overlap with `subject` as a whole. Fix the job and render again until it holds up.
6. Show the result and name anything that differs from the brief. When feedback changes the brief, update `brief.md` before rendering again.

## Video

For anything that moves (text on a clip, animated cut-outs, slideshows, app recordings), follow phase 1 above, then [references/video.md](references/video.md) instead of phase 2. After the references are approved, show a prototype in still images and wait for a second approval before rendering the video.

## Do not invent facts

Use prices, discounts, original prices (`was`), dates, quantities, shop names, and claims such as "No.1" only when the user provided them. Otherwise ask or omit the element.

## job.json

```json
{
  "image": "photo.jpg",
  "style": "tokka",
  "format": ["feed", "ogp"],
  "subject": [0.2, 0.35, 0.6, 0.5],
  "eyebrow": "12月26日(土)・27日(日)",
  "headline": "焼きたて\nクロワッサン",
  "sub": "2日間だけの\nまとめ買い",
  "price": { "label": "5個セット", "was": "1,400円", "value": "980", "unit": "円", "note": "税込" },
  "badge": "いまなら\n*30%*\nOFF",
  "cta": "店舗を見る",
  "per_format": { "ogp": { "headline": "焼きたてクロワッサン" } }
}
```

Only `image` is required. Paths are relative to the job file, including the `styles/` folder and style files. `null` means unset (in `overrides` and style files, it removes the inherited value), and misspelled keys stop with an error. Use two to four elements besides the headline, not all of them.

| Key | Content |
|---|---|
| `headline` | `\n` breaks lines, `*text*` emphasizes, `\*` is a literal asterisk. Aim for two lines of 7–9 Japanese characters |
| `eyebrow` | One short line above the headline: audience, date, or category |
| `sub` | Supporting copy, up to two lines |
| `price` | `value` required; `label`, `was`, `unit`, `note` optional. A string such as `"980円"` or `"¥980"` also works |
| `points` | Array of two or three features, up to 8 characters each |
| `badge` | Up to three lines; wrap the line to enlarge in `*` |
| `cta` | Button label, one line |
| `brand` / `logo` | Shop name text / logo image path |
| `note` | Conditions or disclaimers |
| `subject` | Box `[x, y, width, height]` (0–1) around what text must not cover |
| `focus` / `zoom` | Crop center, default the middle of `subject` / magnification (1–5) |
| `per_format` | Differences for one size, keyed by format name: line breaks, `image`, `focus`, `photo`, `product`, `overrides`, and so on. Everything except `format`, `style`, `quality`, and `out` can differ |
| `photo` | Photo adjustments, e.g. `{"temperature": 0.2, "shadows": 0.3}`. Color temperature, highlights/shadows, curve, sharpen, blur, vignette, and local brightness: see [references/style.md](references/style.md#photo-adjustments). Automatic correction, subject cutout, and background effects: see [references/photo.md](references/photo.md) |
| `product` | For styles that place a cut-out product, such as `shuyaku`: `at` (center), `height`, `rotate`. Move torn edges, fingers, or cutout flaws outside the frame |
| `flip` | Mirror the layout, not the photo: `true`, `false`, or `"auto"` |
| `behind` | `true` places the headline behind the cut-out subject |
| `overrides` | One-off style changes, e.g. `{"colors": {"accent": "#0055AA"}}`. They win over the style's per-layout values. Arrays such as `groups` are replaced whole |

List sizes with `sokyu formats`. `safe_margin` is the fraction of each side the app's own interface covers: in `story`, top 14%, bottom 20%, left and right 6%; in `reel`, bottom 35%. Keep text, logos, and badges out of it; the photo may fill it. Custom sizes such as `1200x600` also work, with sides of 200–6000px and a width/height ratio of 0.4–2.6; long strips such as 728x90 are not supported. `sokyu help` lists all options.

## Resolve warnings

| Code | Action |
|---|---|
| `overflow`, `text_shrunk` | Shorten the copy or move line breaks |
| `line_added` | The headline got more lines than you wrote. Shorten each line |
| `text_overlap` | Shorten one of the two texts named |
| `badge_overlap` | Remove the badge, move it with `overrides.layouts.<layout>.badge.at`, or shorten the headline |
| `low_contrast` | For text on a button or band, the message gives the closest readable color; compare alternatives with `sokyu colors` (see [Custom styles](#custom-styles)). On a photo, lower `photo.brightness`, add a `gradient` shape or `scrim` behind the text (see [references/style.md](references/style.md)), or use a style with solid panels |
| `small_text` | Shorten the text or drop an element |
| `unsafe_area` | Remove elements, or move the badge |
| `missing_glyph` | The font lacks these characters. Use another spelling, or another font through `overrides` |
| `photo_lowres` | Ask for a larger photo; otherwise tell the user it may look soft |
| `cutout_failed`, `cutout_check` | Give `subject`, open the image from `sokyu cutout`, then add `keep` / `drop` marks, or remove the effect |
| `headline_hidden` | The headline was moved to the front. Shorten it or use a photo with space above the subject |
| `behind_no_effect` | Adjust `focus` or `zoom`, or remove `behind` |
| `text_on_subject` | Move the subject with `focus` or `zoom`, move `product.at`, or try `behind`. If the overlap is intended, check by eye that the text is readable and no product name or face is covered |
| `subject_hidden` | A panel, colored shape, or badge covers the subject. Move the subject with `focus` or `zoom`, or change the shape. If it is intended, check by eye that no face or product name is covered |
| `text_hidden` | Move `product.at`, or shrink `product.height` |
| `not_shown` | Drop the key or change the style |
| `no_effect` | The setting is ignored by this style. Remove it |

## Custom styles

For brand colors or fonts, run `sokyu new-style mybrand --from tokka --project` and edit the JSON. See [references/style.md](references/style.md).

To choose a readable color close to a given one, run `sokyu colors '#F28C28' --on '#FFFFFF' -o colors.png`. It keeps the hue, varies the lightness, and compares contrast with each `--on` color (text or background; comma-separated). `recommended` holds the closest color that reaches 3:1 (large text) and 4.5:1 (small text), or `null` if none does; `--min` sets another target. With `-s <style>`, style color names work and `--on` defaults to its `paper` and `ink`. Open the PNG, show it to the user, and let them choose before changing a brand color; hex values must be quoted in the shell.
