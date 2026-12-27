# Photo retouching

Set these under `photo` in `job.json`. The original file is never modified, and the same input always produces the same output.

## Automatic correction

`"auto": true` corrects black and white points, midtones, and color casts within conservative limits. Use `0`–`1` for partial strength. Skip it when a dark, bright, or tinted mood is intentional. Compare the result with the original photo.

## Cut out the subject

An image whose background is already transparent is used as is; no `cutout` is needed.

The cutout uses focus blur, color, and position only: no AI model, no randomness. It is reliable when:

- the background is out of focus or plain, and
- the subject differs from it in color or brightness, and
- the whole subject is inside the frame.

It is unreliable for a white dish on white, dark clothes on a dark background, transparent objects, or subjects touching similar objects.

On a plain background, thin parts such as pins and handles are kept, and soft shadows are treated as background. Hard shadows are removed when the background has a color. On a white or gray background they cannot be told from a gray product; the result is then `fair`, so check the image and add `drop` marks or a mask.

1. Look at the photo and write a tight box around the whole subject as `subject: [x, y, width, height]` in 0–1. Always provide it; results are much better than without. In `job.json`, put it at the top level; `photo.cutout.subject` overrides it for the cutout only.
2. Run `sokyu cutout photo.jpg --subject 0.1,0.03,0.88,0.93 -o cut.png` (use your own box, not these numbers) and open `cut-check.png`, which shows the result on magenta.
3. Fix mistakes with marks `[x, y, radius]`: `keep` for missing parts, `drop` for leftover background. `radius` is a fraction of the long side. On the command line, repeat `--keep x,y,r` and `--drop x,y,r`.
4. Copy the same values into `job.json`.

`quality` is `good`, `fair`, or `poor`. Open the check image even when it is `good`: look for missing corners, thin parts, and leftover shadow. With `poor`, rendering skips the background effect and keeps the original photo; styles that place a cut-out product, such as `shuyaku`, stop with an error. Set `cutout.force: true` only after checking the cutout by eye.

To use a mask made elsewhere, set `cutout.mask` to a transparent PNG or a black-and-white image with the photo's aspect ratio.

## Background effects

```json
{
  "image": "dog.jpg",
  "subject": [0.1, 0.03, 0.88, 0.93],
  "headline": "さんぽ日和",
  "behind": true,
  "photo": {
    "auto": true,
    "cutout": { "drop": [[0.7, 0.42, 0.02]] },
    "background": { "blur": 12, "brightness": 0.85, "saturate": 0.8 }
  }
}
```

- `background.blur`: strength per 1000 of the long side; 6–16 looks natural. `brightness` and `saturate` affect the background only.
- `background.color`: replaces the background with a style color name or `#RRGGBB`. Other background values are ignored.
- `behind: true`: draws the headline behind the subject and adjusts the crop so they overlap slightly. Use a short, one-line headline and a style whose photo fills the frame, such as `kippari`. Check that every character is still readable.
