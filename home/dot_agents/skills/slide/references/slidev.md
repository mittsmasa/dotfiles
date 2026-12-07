# Slidev リファレンス

デッキは Slidev(https://sli.dev/)で作る。構成は 3 つに分かれている。

- `~/.agents/skills/slide/package.json`: `@slidev/cli` と `playwright-chromium`。`~/.agents` の pnpm workspace の 1 つで、ルートの lockfile と `minimumReleaseAge`(7 日)で固定する。Renovate が更新する
- `~/.agents/skills/slide/theme/`: デザイン(`style.css` / `layouts/` / `components/`)。ローカルテーマとして headmatter の `theme:` から絶対パスで読む
- デッキ: `slides.md` 1 枚だけ。依存は持たない

export(PDF / PNG への書き出し)は `slidev export` が内部で Playwright を使って行う。

## セットアップ

```bash
mkdir -p <作業ディレクトリ>/slides
cp ~/.agents/skills/slide/assets/slides.md <作業ディレクトリ>/slides/slides.md
```

- デッキ側で `pnpm install` しない。`package.json` も置かない。依存を足したくなったら skill の package.json の変更として扱う
- `slides.md` の `theme:` はテーマの絶対パス(chezmoi が `assets/slides.md.tmpl` から書き出す)。Slidev は `~` を展開せず、解決できないテーマは黙って無視する(KeyMessage が `Failed to resolve component` になる)ので、書き換えない
- export するとデッキ側に `node_modules/.slidev/`(Slidev の生成キャッシュ)ができる。パッケージは入らない。デッキを git 管理するなら `node_modules/` `png/` `deck.pdf` を ignore する
- `npx` はこの環境では使えない。`pnpm -C ~/.agents/skills/slide exec slidev ...` で skill の slidev を呼ぶ
- `pnpm install` と `slidev export` は sandbox 内だと失敗する(pnpm の store ロック、export が内部で立てる dev server)。sandbox 外で実行する
- `style.css` / `layouts/` / `components/` はデッキ側に置かない。デザインを変えるなら `theme/` を直す

### 依存の install

export の前に毎回実行する。lockfile に差分が無ければすぐ終わる。Renovate がマージした lockfile は chezmoi apply で届くが、node_modules は自動で入れ直されないため。

```bash
pnpm -C ~/.agents install --frozen-lockfile
```

- `--frozen-lockfile` を外さない。lockfile に無い解決をさせないため
- `~/.agents/pnpm-workspace.yaml` の `allowBuilds` は `playwright-chromium` の postinstall(Chromium 取得)を許可する設定。消すと export できない
- 依存の版を上げるのは Renovate(`renovate.json`)。手で上げるなら chezmoi source の `home/dot_agents/` で `pnpm install --lockfile-only` し、ルートの lockfile ごとコミットする

### Chromium

`playwright-chromium` が要求するリビジョンは `~/.agents/node_modules/.pnpm/playwright-core@*/node_modules/playwright-core/browsers.json` の `chromium` に書いてある。キャッシュにあれば何もしなくてよい。

```bash
ls ~/Library/Caches/ms-playwright/ | grep chromium
```

無ければ `pnpm -C ~/.agents/skills/slide exec playwright-chromium install chromium`。

## slides.md の書き方

- スライドの区切りは `---`。先頭の frontmatter(headmatter)はコピーしたまま変えない(`theme:` の絶対パス / `canvasWidth: 1280` / Noto Sans JP)
- 1 枚目は `layout: cover`(headmatter に書いてある)。2 枚目以降は default レイアウト(window-bar 付き)
- 発表者ノートはスライド末尾の `<!-- -->`。骨子(slide.md)のノート欄をここへ移す
- HTML ブロックの中で Markdown を書くときは、前後に空行を入れる。空行が無いと Markdown として解釈されない
- 骨子ファイル `slide.md`(slide-outline が作る)と、Slidev の本文 `slides.md` は別物。取り違えない

## export

デッキのディレクトリを `D` として、skill の slidev に `slides.md` を渡す。出力先は絶対パスで指定する(相対パスは skill のディレクトリ基準になる)。

```bash
D=<作業ディレクトリ>/slides
pnpm -C ~/.agents/skills/slide exec slidev export "$D/slides.md" --output "$D/deck.pdf"
pnpm -C ~/.agents/skills/slide exec slidev export "$D/slides.md" --format png --output "$D/png"   # 2560x1440、目視確認用
```

- 特定のページだけ欲しいときは `--format png --range 3,5-6` を足す
- PPTX が要るときは `--format pptx`(各ページを画像で貼った pptx。テキスト編集はできない)
- export 中に `Failed to patch FloatingVue` が console.error に出るが、出力には影響しない

## 目視検証

`png/*.png` を Read ツールで開いて確認する。観点:

- テキストの見切れ・はみ出し(特に SVG 内のラベル)
- ページ間で同じ要素の位置ズレ(Key Message の有無で図が動いていないか)
- 余白の間延び、要素の端寄り
- Key Message が紙面下にはみ出していないか(図が大きすぎるとき起きる)

## SVG 矢印を HTML 要素の位置に正確に合わせる

矢印の終点を目分量で決めると大抵ズレる。dev server を立ててレンダリングし、`boundingBox()` で実座標を取る。

```bash
pnpm -C ~/.agents/skills/slide exec slidev "$D/slides.md" --port 3031 --open false   # sandbox 外・バックグラウンドで起動
```

```javascript
// measure.mjs(デッキのディレクトリに一時的に置いて node で実行し、終わったら消す)
// playwright-chromium はデッキ側に無いので、skill の node_modules から読む
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
const require = createRequire(`${homedir()}/.agents/skills/slide/`);
const { chromium } = require('playwright-chromium');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:3031/4', { waitUntil: 'networkidle' }); // 4 = ページ番号
await page.evaluate(() => document.fonts.ready);

// 前後のページも DOM に残っているので :visible で表示中のページに絞る
const base = await page.locator('.diagram:visible').boundingBox(); // 矢印オーバーレイの基準要素
for (const t of await page.locator('.chip:visible').all()) {
  const b = await t.boundingBox();
  console.log({ x: b.x - base.x, y: b.y - base.y, w: b.width, h: b.height });
}
await browser.close();
```

- ビューポートを 1280x720 にすると紙面が等倍で描かれ、取れた座標がそのまま紙面座標になる。別サイズにすると紙面が拡大縮小されるので変えない
- `?print` 付きの URL は全ページを並べる表示で、座標が紙面基準にならない。使わない
- 矢印は要素の中心ではなく縁(上端など)を終点にする。中心まで伸ばすと図形やテキストを突き抜けて見える
- 測り終えたら dev server を `kill <pid>` で止め、measure.mjs を消す
