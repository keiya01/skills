# skills

English | [日本語](README_JA.md)

A collection of skills for AI agents such as Claude Code and Codex. Each folder is one skill, so you can pick only the ones you need.

## Skills

| Skill | What it does | Example request |
|---|---|---|
| [sokyu](sokyu/) | Adds headlines, prices, buttons, and more to your own photos and videos to make banners, Instagram images, and videos | "Make a sale banner from this photo" |
| [explain-implementation](explain-implementation/) | Explains a finished implementation as a single HTML page covering the reasons, code, tests, and points to review for each feature | "Explain the implementation so I can review it" |
| [external-skill-import](external-skill-import/) | Inspects a third-party skill in quarantine and rewrites only the safe, useful ideas as your own skill | "Check that this skill is safe, then import it" |
| [product-dev](product-dev/) | Takes a vague request through spec, reference research, prototype, and implementation, with your approval at each phase | "I want a feature like this. Help me work out the spec" |
| [ui-component-design](ui-component-design/) | Creates an interactive component board, shared behavior tests and an implementation index across platforms | "Design a feature component and port it to iOS" |
| [direct-playful-illustration](direct-playful-illustration/) | Creates and reviews playful illustrations while preserving distinctive details and reducing visual clutter | "Keep this poster cute and remove the paper texture" |
| [commit](commit/) | Checks the diff and writes a short, clear commit message | "Commit this" |

See `SKILL.md` in each folder for the steps and requirements.

The skills reply in the language you normally use. sokyu's command output and [README](sokyu/README.md) are in Japanese only.

## Examples

### sokyu

From a single photo, it exports a web banner, an Instagram post, and a story, each with a layout that suits its size.

![A croissant photo with the headline "Freshly Baked Croissants", as a web banner, an Instagram post, and a story](assets/sokyu-bakery-en.jpg)

It can also cut a product out of a photo and place it on colored shapes.

![Cut-out headphones with the headline "Sorane is here.", in three sizes](assets/sokyu-headphone-en.jpg)

It makes videos too, with motion and sound effects for text and products. Click an image to open the original video.

| Photo slideshow | Cut-out product (with sound) | App promo, recorded automatically (with sound) |
|:---:|:---:|:---:|
| [![A bakery video that moves through several photos](assets/sokyu-bakery-video-en.gif)](assets/sokyu-bakery-video-en.mp4) | [![Headphones spin into view and the headline appears one character at a time](assets/sokyu-headphone-video-en.gif)](assets/sokyu-headphone-video-en.mp4) | [![A booking is made in an app shown inside a phone frame](assets/sokyu-app-video-en.gif)](assets/sokyu-app-video-en.mp4) |

The shops, products, and app in these examples are fictional.

### explain-implementation

It brings the processing flow, the ideas behind the code, and the code itself together on one page, with figures and a table of contents. This is part of a page explaining sokyu's video feature.

![A flow diagram and its results on the left, and an explanation with code on the right](assets/explain-implementation-en.png)

### external-skill-import

It inspects a third-party skill before the agent reads it. If the scan finds a problem or does not finish, the import stops.

## Usage

Clone the repository and link the skills you want into your agent's skills folder. This example sets up sokyu for Claude Code.

```sh
git clone https://github.com/keiya01/skills.git
cd skills
mkdir -p ~/.claude/skills
ln -s "$PWD/sokyu" ~/.claude/skills/sokyu
```

For other agents, replace `~/.claude/skills` with that agent's skills folder.

Some skills need other software:

- **sokyu**: Node.js 20 or later, and ffmpeg for videos
- **explain-implementation**: Node.js 20 or later
- **ui-component-design**: Node.js 22.12+ (or Node.js 20.19+), Chrome/Chromium for browser verification, and Swift optionally for the portable contract example
- **external-skill-import**: Python 3 and the [SkillSpector](https://github.com/NVIDIA/SkillSpector) scanner

## License

[MIT License](LICENSE), except for these materials bundled with sokyu, which have their own licenses:

- Fonts (`sokyu/fonts/`): SIL Open Font License 1.1. The license texts are in the `OFL-*.txt` files in the same folder
- Sound effects (`sokyu/sounds/`): by Kenney, CC0. See [LICENSE.txt](sokyu/sounds/LICENSE.txt)

The sample images and videos in `assets/` use edited photos under the [Unsplash License](https://unsplash.com/license). The original photos are not covered by the MIT License.

- Croissants: [arh Lee](https://unsplash.com/photos/freshly-baked-croissants-on-a-baking-sheet-P3uyZxdjhX8), [David Thielen](https://unsplash.com/photos/a-close-up-of-a-croissant-on-a-table-njBYgZhR65o), [Vicky Nguyen](https://unsplash.com/photos/a-piece-of-bread-sitting-on-top-of-a-cork-coaster-AaRR995SYcE)
- Headphones: [Moment InFocus](https://unsplash.com/photos/blue-wireless-headphones-on-pink-background-kvZ2ROQJAUw)
