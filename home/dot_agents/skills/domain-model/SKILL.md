---
name: domain-model
description: アプリが扱う概念を YAML の概念モデルに書き、それに沿って TypeScript の型・スキーマ・分岐を実装し、決まったチェックで一致を確かめる。新規と既存のどちらのサービスでも使う。「種類ごとに中身が違うもの」（授業、通知、ステータス、決済手段、権限、フォームの分岐など）を実装・変更するとき、種類を足すときに使う。既存コードには、触る概念だけをモデルに書いて部分的に入れられる。型が全部 optional の袋になっているとき、`default` で分岐を握りつぶしているときの点検とリファクタにも使う。
---

# domain-model

概念モデル（`model.yaml`）が正本です。実装の書き方は自由ですが、最後に必ずチェックを通します。チェックが止めたら、実装を直すか、モデルが間違っていればユーザーに確認してから YAML を直します。

## 流れ

1. **モデルを読む。** 対象の `model.yaml` を読みます。書き方は [reference/model-spec.md](reference/model-spec.md) にあります。モデルがなければ、ユーザーと話して先に YAML を書き、合意してから実装に入ります。
2. **モデルを足す・直す。** 要件がモデルにない概念、関係、形を必要とするなら、実装の前に YAML の差分をユーザーに見せて合意を取ります。黙って型だけ増やさない。
3. **実装する。** 下の「実装の約束」を守れば、型の書き方（素の TS、zod など）や画面の作りは自由です。
4. **チェックを走らせる。**
   ```sh
   node ~/.agents/skills/domain-model/scripts/check.ts --model path/to/model.yaml --src src/domain --src src/features
   ```
   `--src` は概念の型と、形で分岐するコードを含むディレクトリかファイルです。初回だけ `~/.agents/skills/domain-model` で `pnpm install` を流します（`typescript` と `yaml` を使うため）。
5. **直す。** `✗` が 0 になるまで 3〜4 を繰り返します。`·` は注記で、止まりません（例: planned の形が実装されたので YAML の `status` を外す）。

## 実装の約束

チェックは名前と解決後の型を見ます。次を守ってください。

- **概念ごとに同じ名前の型を export する。** `concepts.Lesson` なら `export type Lesson`。zod の `z.infer` で作った型でもよい。
- **個数を型に出す。**
  - `1`: 必須、単体、`null` / `undefined` なし
  - `0..1`: optional か `| null`
  - `0..n`: 必須の配列。空は空配列で表す
  - `1..`: 必須の空でない配列 `[T, ...T[]]`（zod なら `.nonempty()`）
  - 関係先は、その概念の型そのもの（`Report` なら `Report`）
- **形（shapes）を持つ概念は判別子付き union にする。** 判別子は `shapes.discriminator` の名前で、各メンバーは文字列リテラル 1 つを持つ。形ごとの属性・関係はそのメンバーにだけ置く。全部を optional にした 1 つの型にしない。
- **軸（axes）の値を各メンバーに文字列リテラルで持たせる。** `from: "system"` のように。組み合わせは宣言した形のどれかに一致させる。
- **形で分岐する `switch` は全部の形を扱う。** `default` を置くなら `assertNever(x)` のように `never` で受ける。`default` で残りをまとめて処理しない。
- **planned の形は実装しなくてよい。** 実装するときは、分岐も全部その形に対応させる。
- **タイプ（types）は形を参照する。** `of` の概念の判別子と同じ union（実装済みの形だけ）を `shape` に持たせる。タイプ自体はデータで増えるので、名前や個数のルールをコードの union にしない。

## チェック

| チェック | 止めるもの |
|---|---|
| 前提: 型エラー | `tsc --strict` の型エラー |
| 個数 | 属性・関係がない、count:1 なのに optional や配列、`1..` が空配列を許す、形ごとの union になっていない |
| 網羅性 | 形で分岐する `switch` の扱い漏れ、`never` で受けない `default` |
| 未宣言の組み合わせ | YAML にない形、軸にない値、宣言にない軸の組み合わせ、実装済みのはずの形が型にない、タイプが実装されていない形を指せる |

今は見ないもの: 画面との対応（`placement` などは記録だけ）、名前の揃い、`if` 連鎖での分岐、タイプのデータ（運用で足したタイプの個数ルールが形の範囲に収まるか）。

## 例

`examples/` に授業と通知の 2 例があります。`good*` と `planned-implemented` は通り、`broken*` と `planned-unhandled` は止まります。

```sh
cd ~/.agents/skills/domain-model
pnpm install
pnpm run examples
```
