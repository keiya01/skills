# sokyu

写真や動画の上に見出し・価格・バッジ・ボタンを載せて、バナーやInstagram用の画像・動画を書き出すローカルCLIと、それをAIエージェントから使うためのスキルです。写真の色や明るさも補正できます。画像の生成はしません。写真を外部に送ることもありません。

## 準備(Node.js 20以上)

```sh
npm ci                              # 描画ライブラリを取得
node bin/sokyu.js install-skill     # Codex と Antigravity のスキル置き場にリンクを作る
```

コマンド名 `sokyu` で使いたいときは、このフォルダで `npm link` を実行します。

## 使い方

Codexでは `$sokyu` で呼び出すか、「photo.jpgでセール告知のバナーを作って」のように頼みます。制作は2段階で進みます。

1. **イメージを擦り合わせる**: エージェントが方向の違う参考を3つほど探して見せます。どれで進めるか承認されるまで、制作には進みません。承認された方向と文言は `brief.md` にまとめます。
2. **作る**: `brief.md` に沿って画像を書き出し、ずれがないか見比べて直します。

小さな修正、参考を渡した依頼、確認なしで進めるよう伝えた依頼では、1の承認を省きます。

CLIを直接使うこともできます。

```sh
node bin/sokyu.js render --image photo.jpg -s tokka --headline "焼きたて\n*クロワッサン*" --price 980円 --cta 店舗を見る -f feed,story -o out/
node bin/sokyu.js help
```

`job.json` の `per_format` で、見出しの改行や写真をサイズごとに変えられます。`subject` に商品や顔の範囲を書くと、文字が重なったときに警告します。

## 読みやすい色を探す

指定した色を、色合いを保ったまま明るさだけ変えて並べ、文字や背景の色との明暗差を比べます。大きな文字の目安(3:1)と小さな文字の目安(4.5:1)のそれぞれで、元の色にいちばん近い色をおすすめします。

```sh
node bin/sokyu.js colors '#F28C28' --on '#FFFFFF,#1F2925' -o colors.png
```

`--on` は組み合わせる相手の色です。`-s スタイル名` を付けると、`accent` のような色の名前でも指定できます。`-o` を付けると、見比べるための画像も書き出します。ボタンや帯の文字が読みにくいときは、書き出し時の警告にも代わりの色が出ます。

## 写真の補正と切り抜き

`job.json` の `photo` で、色温度や影・ハイライトなどの補正、自動補正、背景のぼかし、背景色の差し替えができます。`"behind": true` で見出しを被写体の後ろに回せます。

切り抜きはAIモデルを使わず、ボケ量・色・位置から計算します。同じ写真と設定なら、いつも同じ結果です。背景がボケているか無地で、被写体と色が違う写真に向いています。うまく切り抜けないときは警告を出し、元の写真のまま書き出します。無地の背景では、ピンのような細い部品を残し、商品の影は取り除きます。切り抜いた商品を置くスタイル(`shuyaku`)では、画像を作らずに理由を表示します。背景が透明な商品画像は、切り抜かずにそのまま使います。

```sh
node bin/sokyu.js cutout photo.jpg --subject 0.1,0.03,0.88,0.93 -o cut.png
```

詳しくは [references/style.md](references/style.md)(色の補正)と [references/photo.md](references/photo.md)(自動補正と切り抜き)にあります。

## 動画

[ffmpeg](https://ffmpeg.org/) が必要です(Macでは `brew install ffmpeg`)。iPhoneなどのHDR動画も使うときは `brew install ffmpeg-full` を入れると、ふつうの色に直して読み込みます。画像と同じスタイルで文字を載せ、CSSの animation・transition・keyframes と同じ書き方で動かして、MP4にします。

```sh
node bin/sokyu.js video video.json --preview -o out/   # コマの一覧だけを数秒で確かめる
node bin/sokyu.js video video.json -o out/             # MP4を書き出す
node bin/sokyu.js motions                              # 動きのテーマ・keyframes・場面の切り替えの一覧
node bin/sokyu.js record flow.json -o app.mp4          # アプリの操作を自動で撮影する(WebはGoogle Chrome、iOSはXcodeとMaestroが必要)
```

動画・写真・単色の下地をシーンとして並べ、切り抜いた画像やスマホ枠に入れた動画を重ねられます。撮影は、書いた手順どおりに実際のWebページや、シミュレータ上のiOSアプリを操作します。Androidやパソコンのアプリは、録画した動画を素材として使います。スキルから作るときは、参考を見せて承認を得たあと、静止画のプロトタイプを見せ、その承認を得てから動画を書き出します。`"sfx": true` を書くと、動きに合わせて効果音が鳴ります。手持ちの音のファイルも使えます(`sokyu sounds` で一覧)。書き方は [references/video.md](references/video.md) にあります。

## 構成

| 場所 | 内容 |
|---|---|
| `SKILL.md` `references/` | エージェント向けの手順、スタイルJSONの書き方 |
| `styles/` | スタイル定義。ここにJSONを足すと使えるスタイルが増える |
| `src/` `bin/` | CLIのソースコード |
| `motions/` | 動きのテーマ。ここにJSONを足すと使えるテーマが増える |
| `sounds/` | 効果音。Kenneyの素材(CC0、商用可)と、名前の対応表 |
| `src/video/` | 動画の書き出し。CSSの動きの計算、シーンの合成、効果音、ffmpegの呼び出し、WebアプリとiOSアプリの撮影 |
| `src/typeset/` | 文字組みエンジン。字の輪郭から字間を決め、改行と縦組みも行う |
| `fonts/` | 同梱フォント |
| `test/` | テスト(`npm test`)。文言・色・位置を毎回変えて、いつも成り立つ性質を確かめる。失敗したら、表示された seed を使い `FC_SEED=<seed> npm test` で再現できる。`FC_SCALE=5 npm test` で回数を増やせる |

## フォント

Shippori Mincho、Zen Kaku Gothic New、Zen Maru Gothic、Dela Gothic One(いずれも SIL Open Font License 1.1、`fonts/OFL-*.txt`)を同梱しています。
