# Video

`sokyu video video.json` turns video clips, photos, cut-outs, and app recordings into an MP4 (H.264, 30fps). It reuses the still-image styles, so copy, layout, fonts, and warnings work as in `job.json`. Requires `ffmpeg` (`brew install ffmpeg`, or set `SOKYU_FFMPEG`). HDR clips, such as most iPhone recordings, need `brew install ffmpeg-full`; sokyu finds it by itself and converts them to standard color.

## Workflow

Two approvals come before the finished video: the references, then a prototype in still images. The skip rules in SKILL.md phase 1 apply to both.

1. **References**: follow SKILL.md phase 1. Show videos or their frames, and also agree on length, what each scene says, and the motion theme. Stop until the user approves a direction.
2. **Prototype**: write `video.json` next to the material and run `sokyu video video.json --preview -o out/`. It writes only a contact sheet (`-sheet.jpg`) and warnings, in a few seconds. Fix problems first. Then make one full-size still per scene, at the moment everything has appeared, with `--at 1.5,4.2` (seconds, PNG). For an app recording, use a screenshot of the app if it has not been filmed yet.
3. Show the stills and the sheet with a short table: scene, seconds, copy, what moves and how, sound. Say that motion and sound cannot be judged from stills. **Stop and wait for the answer.** If the user asks for changes, update the prototype and show it again.
4. **Build**: after approval, film any app recording, check with `--at` one moment in the middle of each entrance and each scene change, and render without `--preview`.
5. Open the sheet again and compare it with the approved prototype. Name anything that differs. Tell the user you checked still frames, not playback or sound.

## video.json

```json
{
  "format": ["reel", "feed"],
  "style": "kippari",
  "motion": "shizuka",
  "audio": { "file": "bgm.mp3", "volume": 0.6, "fade_out": "1.5s" },
  "scenes": [
    { "video": "clip.mp4", "start": "2s", "duration": "4s", "headline": "咲く瞬間を、\n贈る。", "animate": { "headline": "blur-in 900ms ease-out 300ms" } },
    { "image": "shop.jpg", "duration": "3s", "headline": "お店で、\nどうぞ。", "transition": "wipe-up 600ms cubic-bezier(0.7, 0, 0.2, 1)" }
  ]
}
```

Every content key of `job.json` works at the top level (shared by all scenes) and inside a scene (wins). A scene can also be just a path: `"scenes": ["a.jpg", "b.jpg", "c.mp4"]` is a slideshow. For one scene, omit `scenes` and write `video` or `image` at the top level. Times are `"600ms"`, `"1.2s"`, or a number of seconds.

| Key | Where | Content |
|---|---|---|
| `video` / `image` / `background` | scene | Exactly one. `background` is `#RRGGBB` or `linear-gradient(160deg, #RRGGBB, #RRGGBB)` |
| `start`, `speed`, `loop` | with `video` | Part of the clip to use, playback speed (0.1–10), repeat |
| `duration` | scene, top | Default: the clip's length, the longest layer video, or 3s for an image |
| `sound`, `volume` | scene, top | `"sound": false` mutes the clip. Its own sound is kept by default |
| `transition` | scene, top | How this scene enters. Neighboring scenes overlap by its duration. `"none"` cuts |
| `motion` | scene, top | Motion theme. `sokyu motions` lists themes, keyframes, and transitions. `nashi` moves nothing |
| `animate` | scene, top | Motion per element, below |
| `layers` | scene, top | Extra images or videos, below |
| `sfx` | scene, top | Sound effects timed to the motion, below. Off by default |
| `audio` | top | Background music for the whole video. Path, or `file`, `volume`, `start`, `fade_in`, `fade_out`, `loop` |
| `keyframes`, `transitions` | top | Your own definitions |
| `format`, `fps`, `per_format`, `out` | top | As in `job.json`. Default `reel`, 30fps |

`behind`, `photo.auto`, `photo.cutout`, and `photo.background` do not work on a video background; other `photo` adjustments do. For a clip, `subject` must enclose the subject's whole range of movement. Text color and shading are chosen from three frames of the clip.

## animate

Keys are elements: any text key, `photo`, `video` (clip background), `subject`, `product`, `badge`, a layer's `name`, or `shape-1`, `box-1`, `scrim-1`. Groups are `text`, `shapes`, `boxes`, `scrims`, `layers`. The command output lists each scene's `targets`.

A string is the CSS `animation` shorthand and replaces the theme's motion for that element; `"none"` removes it. An object changes only the keys you write:

```json
"animate": {
  "headline": { "animation": "jump 560ms ease-out 300ms", "split": "chars", "stagger": "45ms", "out": "fade-out 300ms" },
  "photo": "zoom-in scene linear",
  "phone": {
    "animation": "from-bottom 900ms cubic-bezier(0.16, 1, 0.3, 1)",
    "transform-origin": "50% 100%",
    "states": [
      { "at": "2.5s", "transition": "transform 700ms ease-in-out", "transform": "scale(1.4)" },
      { "at": "5s", "transition": "transform 500ms ease-in-out", "transform": "scale(1)" }
    ]
  }
}
```

- `animation`: entrance or loop. Comma-separate several. `scene` can stand for the scene's length.
- `out`: exit. It ends exactly when the scene ends; a delay makes it end that much earlier.
- `states`: CSS `transition`. From `at`, the listed properties move to the new values and stay there.
- `style`: fixed properties. `transform-origin`: default `50% 50%`.
- `split`: `lines` or `chars`, for `eyebrow`, `headline`, `sub`, `note`, `brand`. `stagger` is the delay between pieces.

`style`, `states`, and `out` apply to the whole element, on top of `animation`. A box behind text, such as a button face, moves with its text unless `boxes` or `box-1` is set.

**Properties**: `opacity`, `transform` (`translate`, `scale`, `rotate`, `skew` and their X/Y forms), `translate`, `scale`, `rotate`, `filter` (`blur`, `brightness`, `contrast`, `saturate`, `grayscale`, `sepia`), `clip-path` (`inset`, `circle`, `polygon`). **Units**: `px` (at a 1080px-wide frame), `%` (of the element), `vw`, `vh`, `deg`. **Easing**: all CSS timing functions, including `cubic-bezier()`, `steps()`, `linear()`.

```json
"keyframes": {
  "spin-in": {
    "0%": { "transform": "translate(60%, -120%) rotate(200deg)" },
    "70%": { "transform": "translate(0%, 3%) rotate(-8deg)", "animation-timing-function": "ease-out" },
    "100%": { "transform": "translate(0%, 0%) rotate(0deg)" }
  }
},
"transitions": { "drop": { "enter": "from-top", "leave": "fade-out", "duration": "500ms", "timing": "ease-in" } }
```

Differences from CSS: `fill` defaults to `both` for the first animation (elements stay hidden until their delay ends) and `forwards` for the others. Write the same functions in the same order in every keyframe of `transform` and `filter`; other combinations stop with an error.

Save reusable motion as `motions/<name>.json` next to the job, in the working directory, or in `~/.sokyu/motions/`, with `extends`, `animate`, `transition`, `keyframes`, `transitions`. A style can name its default with `"motion": "hazumu"`.

## Sound effects

`"sfx": true` plays bundled sounds in time with the motion: things that fly in, land, pop, or get stamped, letters that appear one by one, and scene changes that slide or wipe. Quiet fades, loops, `out`, and `states` stay silent. Timing follows `animate`, so changing the motion moves the sound too.

Write an object to choose sounds per element; the rest stays automatic:

```json
"sfx": {
  "volume": 0.8,
  "headline": "tick",
  "sub": "none",
  "badge": { "sound": "whoosh.mp3", "at": "start", "volume": 1.2 },
  "phone": ["rise", { "sound": "click", "at": "2.5s", "pitch": 3 }],
  "transition": "none"
}
```

- Keys: as in `animate`, plus `transition` and `volume` (0–4, all effects). `"none"` silences an element. A scene's `sfx` is merged into the top one; `false` turns it off there.
- `sound`: a name from `sokyu sounds`, or the path of the user's own file. Every sound is brought to a similar loudness.
- `at`: `start`, `land` (when the element has visibly arrived), or a time from the start of the scene. `pitch`: semitones.
- With `split`, the sound repeats for each character or line.
- For a video from `sokyu record`, taps and typing get sounds by themselves. Naming the layer here replaces them.
- The output lists each effect's time in `sfx`. You cannot judge how it sounds: ask the user to listen.

Bundled sounds are by Kenney, CC0: free for commercial use, no credit needed. For files the user brings, tell them to check the site's license; many free sites allow use in videos but forbid redistributing the files.

## layers

```json
"layers": [
  { "name": "phone", "video": "app.mp4", "at": [0.5, 0.7], "width": 0.45, "frame": "phone", "animate": "from-bottom 900ms ease-out" },
  { "name": "cup", "image": "cup.jpg", "cutout": { "subject": [0.2, 0.1, 0.6, 0.8] }, "at": [0.8, 0.6], "height": 0.3, "rotate": 8, "shadow": true }
]
```

`at` is the center; `width` or `height` is a fraction of the frame. `cutout` takes `true`, or the options of `photo.cutout`. `order`: `back` (behind shapes), `middle` (default, behind text), `front`. `radius`, `opacity`, `shadow` (`true` or `{color, opacity, blur, x, y}`), and for videos `start`, `speed`, `loop`, `sound` (default off), `volume`.

## Record an app

Both kinds write the video and `<name>.marks.json` beside it, with the times of taps and typed characters. With `"sfx": true`, a layer or background that uses the video plays `click` and `tick` at those times. Keep the two files together.

### Web app

`sokyu record flow.json -o app.mp4` opens the page in Chrome, performs the steps, and films it. It steps the page's clock frame by frame, so motion is smooth regardless of machine speed.

```json
{
  "url": "http://localhost:3000",
  "device": { "width": 390, "height": 844, "scale": 2.5 },
  "steps": [
    { "wait": "1s" },
    { "tap": "text=はじめる", "then": "0.8s" },
    { "type": "#name", "text": "ひなた" },
    { "scroll": 400, "in": "main", "duration": "1s" },
    { "waitFor": ".result" },
    { "tap": "#save", "then": "2s" }
  ]
}
```

- Steps: `wait`, `tap`, `type`, `press`, `scroll` (pixels or a selector), `waitFor` (its waiting time is not filmed), `goto`. `then` holds after any step. Selectors follow Playwright.
- `url` can be a local HTML file. `"pointer": false` hides the tap rings. For a desktop page, set `device` to e.g. `{"width": 1280, "height": 800, "scale": 1.5, "mobile": false}`.
- The result lists the time and position of each tap; use them in `states` to zoom in.
- Steps act on the real app. Do not submit orders, messages, or payments, and do not film personal data, unless the user asked for that exact step.
- Chrome often cannot start inside an agent sandbox. Ask to run this command outside it. Video embedded in the page, and sound, are not recorded.

### iOS app on the simulator

Write `app` (the Bundle ID) instead of `url`. Needs a Mac with Xcode, an iOS simulator, and [Maestro](https://github.com/mobile-dev-inc/maestro) with Java 17+ (on `PATH`, or set `SOKYU_MAESTRO`). Ask before installing any of them.

```json
{
  "app": "com.apple.reminders",
  "setup": [{ "tap": "続ける" }],
  "steps": [
    { "tap": "/リマインダー、.*件のリマインダー/" },
    { "tap": "新規" },
    { "type": "", "text": "コーヒー豆を買う" },
    { "tap": "完了", "nth": 0 },
    { "tap": "円", "nth": 0, "then": "2.5s", "sound": "chime" }
  ]
}
```

- Targets: visible or accessibility text (whole string), `/regular expression/`, `id=Return`, or `50%,40%` of the screen. `nth` picks one of several, from 0.
- Steps: `wait`, `tap`, `type` (`""` types into the focused field), `press`, `swipe` (`up`, `down`, `left`, `right`; optional `in`), `waitFor`. `then` holds after a step. `sound` replaces `click` for that step and plays just after the result starts to appear.
- `setup` runs before filming, such as welcome screens. `install` is the path of a `.app` built for the simulator. App Store apps cannot be installed; ask for a screen recording.
- `device` names a simulator. By default sokyu creates and uses its own, `sokyu-record`, and leaves others alone. The app's data stays there between runs, so remove what an earlier run added, or do it in `setup`.
- The tool is slow and uneven, so sokyu films first and then re-times: it cuts idle time, spaces typed characters evenly, and takes each time from the frame where the screen changed. Check the result with `--at` at some `taps` and `keys` times. `no_change` means a step changed nothing visible.

For Android and desktop apps, ask the user for a screen recording and use it as a layer's `video`.

## Warnings

Those in SKILL.md, plus:

| Code | Action |
|---|---|
| `low_contrast` | Measured over time, with motion. See the time in the message and check it with `--at` |
| `too_fast` | Lengthen the scene, or shorten the entrance or the scene change. Time during scene changes does not count |
| `text_hidden` | A front layer covers text for 0.2s or longer. Move it or use `"order": "middle"` |
| `clip_short` | Shorten `duration` or set `"loop": true` |
| `layer_lowres` | Ask for larger material, or record with a larger `scale` |
