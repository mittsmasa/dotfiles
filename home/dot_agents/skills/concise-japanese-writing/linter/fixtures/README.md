# fixtures

`ng.md` の各行は、末尾のコメントに書いた ID のルールで指摘が出ることを確かめる。`ok.md` は指摘が 0 件になることを確かめる。

| ID | 中身 | 拾うルール |
|---|---|---|
| B3 | 逆接の「が」が 1 文に 2 回 | ja-technical-writing/no-doubled-conjunctive-particle-ga |
| B4 | 読点が 1 文に 4 個以上（名詞の列挙の読点は数えない） | ja-technical-writing/max-ten（warning） |
| B4-kanji | 漢字が 7 字以上続く | ja-technical-writing/max-kanji-continuous-len（warning） |
| B5 | ら抜き言葉 | ja-technical-writing/no-dropping-the-ra |
| B5-sa | さ入れ言葉 | prh（B5） |
| B5-keigo | 二重敬語 | prh（B5） |
| D1 | 同音異義語の変換ミス | prh（D1） |
| D2 | 同じ語の連続 | ja-technical-writing/ja-no-successive-word |
| D2-ime | IME の打ち間違い（かなの中の英字） | ja-technical-writing/ja-unnatural-alphabet |
| D2-pair | 閉じていない括弧 | ja-technical-writing/no-unmatched-pair |
| D3 | 表記ゆれ（ユーザ / サーバ） | prh（D3） |
| D4 | 全角数字 | prh（D4） |
| G2 | ひらがなに開く語 | prh（G2） |
| G3 | 送り仮名・表記の統一 | prh（G3） |
| G5 | 全角の「，」「．」 | prh（G5） |
| nakaguro | 中黒で 3 語以上を並べる | prh |
| dash | 地の文のダッシュ | prh |
| metaphor | 比喩の動詞（効く、倒す、潰す、溶かす、静かに〜）。「潰す」は字義どおりの使い方でも検出する | prh |
| bold | 太字にならず、そのまま表示される `**`。cjkFriendlyEmphasis を有効にしたサイトの原稿では、この指摘は無視してよい | prh |

linter で拾わないもの: 「の」の連鎖（B3 の一部）。no-doubled-joshi は「の」の重なりを常に例外にしており、strict にするとほかの例外も外れて誤検知が増えるため。`references/review.md` のチェックリストで見る。
