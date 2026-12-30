# skills

[English](README.md) | 日本語

Claude Code や Codex などのAIエージェントで使うスキル集です。1フォルダが1スキルで、必要なものだけ選んで使えます。

## スキル一覧

| スキル | できること | 頼み方の例 |
|---|---|---|
| [sokyu](sokyu/) | 手持ちの写真や動画に見出し・価格・ボタンなどを載せて、バナー、Instagram用の画像、動画を作る | 「この写真でセール告知のバナーを作って」 |
| [explain-implementation](explain-implementation/) | できあがった実装を、機能ごとに理由・コード・テスト・確認してほしい点をまとめた1枚のHTMLで説明する | 「レビューできるように実装を説明して」 |
| [external-skill-import](external-skill-import/) | 外部のスキルを隔離して検査し、安全に使える考え方だけを自分用のスキルに書き直す | 「このスキルを安全か確かめて取り込んで」 |
| [product-dev](product-dev/) | あいまいな要望から、仕様の整理、参考探し、試作、実装まで、段階ごとに承認を取りながら進める | 「こんな機能がほしい。仕様から一緒に考えて」 |
| [ui-component-design](ui-component-design/) | コンポーネントボード、共通の動作テスト、プラットフォーム別の実装索引を作る | 「機能のUIを設計してiOSにも移植したい」 |
| [direct-playful-illustration](direct-playful-illustration/) | 広告や挿絵の可愛さを残し、質感や装飾を調整してAIっぽさを抑える | 「このポスターの可愛さを残して紙っぽさを消して」 |
| [commit](commit/) | 差分を確かめて、短く要点の伝わるコミットメッセージを書く | 「コミットして」 |

手順や必要なものなどの詳細は、各フォルダの `SKILL.md` にあります。sokyu には、人向けの [README](sokyu/README.md) もあります。

## できること

### sokyu

手持ちの写真1枚から、Webバナー、Instagramの投稿、ストーリーズを、それぞれに合う配置で書き出します。

![クロワッサンの写真に見出しを載せた、Webバナー、Instagram投稿、ストーリーズの3サイズ](assets/sokyu-bakery.jpg)

写真から商品を切り抜いて、色の面の上に置くこともできます。

![切り抜いたヘッドホンに「ソラネ、新発売。」の見出しを合わせた3サイズ](assets/sokyu-headphone.jpg)

文字や商品に動きと効果音を付けた動画も作れます。画像を押すと、元の動画を開けます。

| 写真をつないだスライドショー | 切り抜いた商品の動画(効果音つき) | アプリの操作を自動で撮影した紹介動画(効果音つき) |
|:---:|:---:|:---:|
| [![写真が順に切り替わるパン屋の動画](assets/sokyu-bakery-video.gif)](assets/sokyu-bakery-video.mp4) | [![ヘッドホンが回りながら現れ、見出しが1文字ずつ出る動画](assets/sokyu-headphone-video.gif)](assets/sokyu-headphone-video.mp4) | [![スマートフォンの枠の中で予約の操作が進む動画](assets/sokyu-app-video.gif)](assets/sokyu-app-video.mp4) |

見本の店名、商品名、アプリは架空のものです。

### explain-implementation

処理の流れ、考え方、実際のコードを、図や目次の付いた1つのページにまとめます。次は、sokyu の動画機能を説明したページの一部です。

![左は処理の流れの図と実行結果、右は考え方とコードの説明が並ぶページ](assets/explain-implementation.png)

### external-skill-import

外部のスキルを、読み込む前に検査します。問題が見つかったときや、検査が最後まで終わらなかったときは、取り込みを止めます。

## 使い方

リポジトリを取得し、使いたいスキルのフォルダを、エージェントのスキル置き場にリンクします。次は、Claude Code で sokyu を使う例です。

```sh
git clone https://github.com/keiya01/skills.git
cd skills
mkdir -p ~/.claude/skills
ln -s "$PWD/sokyu" ~/.claude/skills/sokyu
```

ほかのエージェントでは、`~/.claude/skills` をそのエージェントのスキル置き場に読み替えてください。

スキルによっては、別のソフトも必要です。

- **sokyu**: Node.js 20以上。動画を作るときは ffmpeg
- **explain-implementation**: Node.js 20以上
- **ui-component-design**: Node.js 22.12以上（または20.19以上）、ブラウザ検証にChrome/Chromium。移植の例を検証する場合はSwift
- **external-skill-import**: Python 3 と、検査ツールの [SkillSpector](https://github.com/NVIDIA/SkillSpector)

## ライセンス

[MIT License](LICENSE) です。ただし、sokyu に同梱している次の素材には、それぞれのライセンスが適用されます。

- フォント(`sokyu/fonts/`): SIL Open Font License 1.1。ライセンス文は同じフォルダの `OFL-*.txt` にあります
- 効果音(`sokyu/sounds/`): Kenney の素材、CC0。詳しくは [LICENSE.txt](sokyu/sounds/LICENSE.txt) にあります

`assets/` の見本画像と動画には、[Unsplash License](https://unsplash.com/license) の写真を加工して使っています。元の写真はMIT Licenseの対象外です。

- クロワッサン: [arh Lee](https://unsplash.com/photos/freshly-baked-croissants-on-a-baking-sheet-P3uyZxdjhX8)、[David Thielen](https://unsplash.com/photos/a-close-up-of-a-croissant-on-a-table-njBYgZhR65o)、[Vicky Nguyen](https://unsplash.com/photos/a-piece-of-bread-sitting-on-top-of-a-cork-coaster-AaRR995SYcE)
- ヘッドホン: [Moment InFocus](https://unsplash.com/photos/blue-wireless-headphones-on-pink-background-kvZ2ROQJAUw)
