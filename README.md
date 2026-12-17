# Tategaki Writer（縦書きライター）

Obsidian で、日本語を**縦書きのまま書ける**プラグインです。パソコン（Windows / Mac）だけでなく、**iPhone・iPad・Android でも動きます**。

- 縦書きで入力・編集できる（日本語入力に対応）
- 青空文庫形式のルビ：`｜漢字《かんじ》`、`漢字《かんじ》`（漢字の直後なら｜は省略可）
- 傍点：`《《傍点》》`
- 半角の2桁数字や `!?` は縦中横
- 書いている段落だけ記号のまま、ほかの段落はルビ表示
- 明朝体／ゴシック体、文字の大きさ、行間、1行の文字数（画面に合わせることも可）
- 字数（選んだ範囲の字数も）と、400字詰め原稿用紙の枚数の目安
- 小さなツールバー：ルビ、傍点、ダッシュ（――）、三点リーダー（……）、元に戻す、やり直す
- 紙の色：生成り／白／テーマに合わせる。ダークモード対応
- iPad の画面分割、外付けキーボード（Cmd+Z / Cmd+Shift+Z）に対応
- 保存先は元の Markdown ファイルのまま。プロパティ（フロントマター）はそのまま残します

## 使い方

- コマンドパレットで「**今のノートを縦書きで開く**」
- 左のリボンの本のアイコン、またはファイルを長押し（右クリック）して「縦書きで開く」
- 戻るときは画面右上の「横書きで開く」ボタン、またはコマンド「横書きに戻す」
- ノートのプロパティに `tategaki: true` を書いておくと、開いたときに自動で縦書きになります

### ルビのつけ方

- 漢字を入力した直後にツールバーの「ルビ」を押すと `《》` が入り、そのまま読みを入力できます
- 文字を選んでから「ルビ」を押すと `｜選んだ文字《》` になります
- `｜《` と書くと、ルビにならずに `《` がそのまま表示されます

## 設定

| 項目 | 内容 |
| --- | --- |
| プリセット | 文庫本ふう（38字）、応募原稿ふう（40字）、原稿用紙ふう（20字）、画面いっぱい |
| 書体 | 明朝体／ゴシック体 |
| 文字の大きさ | パソコン・iPad 用と、スマホ用を別々に設定 |
| 行間 | 1.3〜2.6 |
| 1行の文字数 | 0 で画面に合わせる |
| 紙の色 | 生成り／白／テーマに合わせる |
| 書きながらルビを表示 | オフにすると常に記号のまま |
| 下の小さなツールバーを表示 | ルビ・傍点・ダッシュなどのボタンと字数 |
| 行頭に薄い線を引く | 行の頭のそろいと、字下げの空白が見やすくなる |
| 自動で縦書き | `tategaki: true` のノートを縦書きで開く |

## 注意

- 縦書き画面はテキストを書くための画面です。リンクや画像、表などの Markdown の表示はしません（文字としてはそのまま残ります）
- 見出し（`# 見出し`）は太字で表示します

---

## English

Tategaki Writer adds a vertical (tategaki) writing view for Japanese text that works on desktop and on mobile (iPhone, iPad, Android).

- Type and edit directly in vertical text, with full IME support.
- Aozora Bunko style ruby (`｜漢字《かんじ》`, `漢字《かんじ》`) and emphasis dots (`《《傍点》》`).
- The paragraph you are writing shows the raw markup; all other paragraphs show rendered ruby.
- Mincho / Gothic fonts, font size (separate size for phones), line height, characters per line.
- Character count (also for the selection) and a 400-character manuscript page estimate.
- Saves back to the original Markdown file and keeps frontmatter untouched.
- Open with the command "今のノートを縦書きで開く", the ribbon icon or the file menu. Notes with `tategaki: true` in their properties open vertically.

## License

MIT
