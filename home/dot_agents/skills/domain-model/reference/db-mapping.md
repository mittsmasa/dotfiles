# model.yaml から DDL への変換

`node scripts/sql.ts --model model.yaml` は、model.yaml から PostgreSQL の DDL を stdout に出します。出力は YAML の宣言順で決まり、同じ YAML からは同じ DDL が出ます。既存の DB と比べるときは、この DDL との差分を人が見ます。

`create table` をすべて出したあとに、FK を `alter table ... add foreign key` でまとめて張ります。後ろで宣言したテーブルを `create table` の中で参照すると `relation does not exist` になるからです。

## 変換規則

| モデル | DDL |
|---|---|
| 概念、タイプ | テーブル（名前は snake_case、単数形のまま。予約語は `"user"` のように引用する） |
| 属性 `id` | 主キー。無ければ `id bigint generated always as identity` を足す |
| `string` / `number` / `boolean` / `datetime` | `text` / `numeric` / `boolean` / `timestamptz` |
| `?` なし / あり | `not null` / null 可 |
| 入れ子の属性 | 接頭辞付きの列に平らにする（`sectionProgress.pass` → `section_progress_pass`） |
| 関係 `1` / `0..1` | 持つ側に FK 列 `<関係名>_id`（`not null` / null 可）。型は参照先の主キーに合わせる |
| 関係 `0..n` / `1..`、相手に逆向きの `1` / `0..1` がある | 何も足さない。相手側の FK で表れる |
| 関係 `0..n` / `1..`、相手に逆向きの `0..n` / `1..` がある | 中間テーブル `<A>_<B>`（名前順、1 回だけ） |
| 関係 `0..n` / `1..`、逆向きが無い | 相手側に FK 列 `<持つ側>_id`（持つ側が親の 1:N）。関係が概念の直下にあり、同じ相手を指す関係がほかに無いときだけ `not null` |
| `1..` | DDL では強制できないので、テーブルの前にコメントで残す |
| 形 | 単一テーブル。判別列に `check (kind in (...))`。形ごとの属性と関係は null 可の列にし、形ごとの必須を `check (kind <> 'x' or (... is not null))` で書く |
| 同名の列を複数の形が持つ | 型が同じなら 1 列にまとめる。違えば `DDL にできない` で止まる（exit 1） |
| 軸 | 列と、値の `check` |
| `status: planned` の形 | 判別列の値、列、関係のどれにも含めない。テーブルの前に `-- planned: <形>` |
| タイプの `shapeField` | 列と、実装済みの形だけを許す `check` |

## しないこと

- 軸の組み合わせの `check`（どの形がどの軸の値を取るか）は作らない。TS の型とチェックで守る
- `number` を整数と小数に分けない。すべて `numeric` になる。整数の列が要るなら、生成した DDL を手で直す
- インデックス、`on delete`、一意制約は出さない。業務の要件で決まるので、生成した DDL に手で足す
