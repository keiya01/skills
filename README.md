# skills

Claude Code や Codex などのAIエージェントで使うスキル集です。1フォルダが1スキルで、必要なものだけ選んで使えます。

## スキル一覧

| スキル | できること | 頼み方の例 |
|---|---|---|
| [sokyu](sokyu/) | 手持ちの写真や動画に見出し・価格・ボタンなどを載せて、バナー、Instagram用の画像、動画を作る | 「この写真でセール告知のバナーを作って」 |
| [explain-implementation](explain-implementation/) | できあがった実装を、機能ごとに理由・コード・テスト・確認してほしい点をまとめた1枚のHTMLで説明する | 「レビューできるように実装を説明して」 |
| [external-skill-import](external-skill-import/) | 外部のスキルを隔離して検査し、安全に使える考え方だけを自分用のスキルに書き直す | 「このスキルを安全か確かめて取り込んで」 |

手順や必要なものなどの詳細は、各フォルダの `SKILL.md` にあります。sokyu には、人向けの [README](sokyu/README.md) もあります。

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
- **external-skill-import**: Python 3 と、検査ツールの [SkillSpector](https://github.com/NVIDIA/SkillSpector)

## ライセンス

[MIT License](LICENSE) です。ただし、sokyu に同梱している次の素材には、それぞれのライセンスが適用されます。

- フォント(`sokyu/fonts/`): SIL Open Font License 1.1。ライセンス文は同じフォルダの `OFL-*.txt` にあります
- 効果音(`sokyu/sounds/`): Kenney の素材、CC0。詳しくは [LICENSE.txt](sokyu/sounds/LICENSE.txt) にあります
