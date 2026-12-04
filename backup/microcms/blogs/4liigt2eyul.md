---
id: '4liigt2eyul'
title: '【Rails】ロックの仕組みをアプリ層とDB層で理解する。'
excerpt: "PostgreSQLとRailsを例に、行ロック・テーブルロック・排他ロック・共有ロックといったDBレベルのロックから、悲観ロック・楽観ロック（lock_version）の設計戦略まで体系的に解説。実務でupdateではなくupdate_columnsを選ぶ理由もSQL付きで紹介します。\n"
publishedAt: '2026-11-30T09:41:17.838Z'
updatedAt: '2026-11-30T09:41:43.780Z'
category:
  {
    'id': 'tolne89kt',
    'createdAt': '2026-09-27T05:45:21.291Z',
    'updatedAt': '2026-09-27T05:45:21.291Z',
    'publishedAt': '2026-09-27T05:45:21.291Z',
    'revisedAt': '2026-09-27T05:45:21.291Z',
    'name': 'テクノロジー',
  }
tags:
  [
    {
      'id': '9a36fkk3s6d',
      'createdAt': '2026-11-30T07:40:23.222Z',
      'updatedAt': '2026-11-30T07:40:23.222Z',
      'publishedAt': '2026-11-30T07:40:23.222Z',
      'revisedAt': '2026-11-30T07:40:23.222Z',
      'name': 'Ruby on Rails',
    },
    {
      'id': '0i5jrbjnt',
      'createdAt': '2026-11-30T09:41:29.909Z',
      'updatedAt': '2026-11-30T09:41:29.909Z',
      'publishedAt': '2026-11-30T09:41:29.909Z',
      'revisedAt': '2026-11-30T09:41:29.909Z',
      'name': 'PostgreSQL',
    },
  ]
eyecatch: null
---

# はじめに

Webアプリケーション開発において、複数のリクエストが同時に同じデータを更新する「競合」を防ぐために**ロック**の仕組みは欠かせません。

しかし、「行ロック」「テーブルロック」「排他ロック」「悲観ロック」「楽観ロック」など用語が多く、どのレイヤーで何が起きているのか混同しがちです。

この記事では、ロックの全体像を整理したうえで、Rails における実践的な使い分けの例を解説します。

1.  **DBレベルのロック**
2.  **アプリケーションレベルのロック**（悲観ロック・楽観ロック）
3.  **Rails での具体的なユースケース**

アプリケーションはRails、DBはPostgreSQLを例にします。

# DBレベルのロック

MySQLやPostgreSQLなどのRDBは、データの整合性を守るためDBエンジン自身が同時アクセスがあった際に強制的に待たせるロックの仕組みを備えています。

後述するアプリケーション側のロックと対比して**物理ロック**とも呼びます。

DBのロックは、**ロックの範囲**と**モード**の2軸で整理できます。

## 1\. ロックの範囲

| 範囲                                         | 特徴                                   | ユースケース                                                                   | 指定方法                                             |
| -------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------- |
| **行ロック**                                 | 対象の**１レコードのみ**をロックする。 | 他のレコードへの同時アクセスを止めずに、特定のデータだけを安全に更新したい場合 | **SQL**：`SELECT ... FOR UPDATE`（インデックスあり） |
| **Rails**：`User.lock.find(1)` / `with_lock` |

|
| **ページロック** | DB内部の**データ管理単位（ページ）**ごとにロックする。 | 開発者が明示的に選ぶことはなく、DBエンジンがロック管理のコストを最適化したい場合に内部で使われる。 | **指定不可**（DBエンジンが内部で自動制御） |
| **テーブルロック** | **テーブル全体**を丸ごとロックする。 | テーブル全体の一括更新・構造変更など、処理中に他のデータも含めて一切の割り込みを許したくない場合。 | **SQL**：`LOCK TABLE users IN ... MODE`

**Rails**：標準メソッドなし（`execute` で生SQLを発行）

|

```ruby
# 行ロックの例: 主キーやインデックスが貼られた条件で lock すると行ロックになる
User.transaction do
  user = User.lock.find(1)
  # => SELECT "users".* FROM "users" WHERE "users"."id" = 1 LIMIT 1 FOR UPDATE

  user.update!(balance: user.balance - 1000)
end # トランザクション終了時(commit or rollback)でロック解除

# テーブルロックの例: Rails標準メソッドはないので生SQLを発行。
User.transaction do
  # ACCESS EXCLUSIVE は読み取り（SELECT）も含めすべてのアクセスをブロックする最も強いテーブルロック
  ActiveRecord::Base.connection.execute("LOCK TABLE users IN ACCESS EXCLUSIVE MODE")
  # メンテナンス処理（トランザクション終了時に自動でロック解除される）
end
```

⚠️**注意点**

`SELECT ... FOR UPDATE` は本来「行ロック」ですが、`WHERE` 句の条件にインデックスがないと全行スキャンが走り、結果的に**テーブル全体の行がロックされた状態**になってシステム全体が詰まる原因になります。

## 2\. ロックのモード

DBがロックをかける際、**他のトランザクションに何を許可するのか**を指定するのがモードです。

主に以下の2つを使います。

### 排他ロック（Exclusive Lock）

他の処理からのロック付き読み取りも更新・削除もNG。ロック指定なしの通常SELECTはブロックしない。

- **指定方法（SQL）**：`SELECT ... FOR UPDATE`を指定する
- **ユースケース**: 取得したデータをそのまま更新・削除する前提で、他の処理に割り込まれたくない場合。
  - Railsの`lock`/`with_lock`や、SQLの`UPDATE`, `DELETE`文の裏では自動的に使われている。

```ruby
# lockはFOR UPDATE(排他ロック)になる
User.transaction do
  user = User.lock.find(1)
  # => SELECT "users".* FROM "users" WHERE "users"."id" = 1 LIMIT 1 FOR UPDATE

  user.update!(balance: user.balance - 1000)
end
```

### 共有ロック（Shared Lock）

他の処理からのロック付き読み取り(共有ロックの取得)はOK。更新・削除や排他ロックはNG。

- **指定方法（SQL）**：`SELECT ... FOR SHARE`を指定する
- ユースケース: 自分自身はデータ書き換えしないが、参照して別テーブルへ記録する間など、元のデータが他から書き換えられないことを保証したい場合

```ruby
# 共有ロックの例
User.transaction do
  user = User.lock("FOR SHARE").find(1)
  # => SELECT "users".* FROM "users" WHERE "users"."id" = 1 LIMIT 1 FOR SHARE

  # 参照している間、他のトランザクションがこのレコードを書き換えるのを防ぐ
  PointHistory.create!(user_id: user.id, snapshot_balance: user.balance)
end
```

整理すると以下です。

| モード     | ルール                                                                             | 指定方法                                                                        |
| ---------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 排他ロック | 他の処理からの**ロック付き読み取りも、書き換え（更新・削除）もNG**（完全に独占）。 | **SQL**：`SELECT ... FOR UPDATE`（および`UPDATE`・`DELETE` 文の裏側で自動付与） |

**Rails**：`User.lock.find(1)` / `with_lock`

|
| 共有ロック | 他の処理の**読み取り（共有ロックの取得）はOK**。**書き換えや排他ロックはNG**。 | **SQL**：`SELECT ... FOR SHARE`

**Rails**：`User.lock("FOR SHARE").find(1)`

|

# アプリケーションレベルのロック

DBのロックは、**1つのトランザクション(DB接続)の間**しか維持しません。

例えば、「ユーザーが編集画面を開き、数分考えてから保存ボタンを押す」ような処理をDBロックだけで行おうとすると、数分間DB接続とロックを占有することになりシステムが破綻します。

そのため、アプリケーションレベルで用途に応じて悲観ロック、楽観ロックを使い分けます。

## 悲観ロック

競合が起きる前提で、アプリ側から`SELECT ... FOR UPDATE` などを発行し、**明示的かつ事前に DB の物理ロック（行・排他ロック）を取りにいく**方法

- **ユースケース**: 1回のリクエスト内の短いトランザクションで完結し、競合エラーにできない処理。
- **指定方法（SQL / Rails）**：

  - **SQL**：トランザクション内で `SELECT ... FOR UPDATE` を発行する。
  - **Rails**：`transaction` ブロック内で `lock` を呼ぶか、`with_lock` メソッドを使用する。

```ruby
# with_lock ブロックを抜けるまで他の処理を待たせる
user = User.find(1)
user.with_lock do
  # => SELECT "users".* FROM "users" WHERE "users"."id" = 1 LIMIT 1 FOR UPDATE

  user.update!(balance: user.balance - 1000)
end
```

## 楽観ロック

競合は滅多に起きない前提で、画面を開いて編集している間はロックを持たず、**更新する瞬間**にアプリ側で「読み込み時からバージョン（`lock_version`）が変わっていないか」をチェックする方法

- 仕組み：Rails ではテーブルに `lock_version` カラムを追加するだけで有効になります。更新時にバージョンが変わっていた場合は `ActiveRecord::StaleObjectError` が発生します。
- ユースケース：編集画面の保存など、HTTP リクエストをまたぐ処理。
- **指定方法（SQL / Rails）**：

  - **SQL**：テーブルにバージョン管理用カラムを用意し、`UPDATE ... SET ..., lock_version = 2 WHERE id = 1 AND lock_version = 1` のように更新条件にバージョンを含める。
  - **Rails**：マイグレーションでテーブルに `lock_version` **カラム（integer）を追加するだけ**で自動的に有効になる（フォームをまたぐ場合は `hidden_field :lock_version` を含める）。

```ruby
# マイグレーション（lock_version カラムを追加するだけで有効になる）
add_column :articles, :lock_version, :integer, default: 0, null: false

# 更新時に自動でバージョンチェックと加算が行われる
article = Article.find(1) # lock_version: 1

article.update!(title: "新しいタイトル")
# => UPDATE "articles" SET "title" = '新しいタイトル', "lock_version" = 2 WHERE "articles"."id" = 1 AND "articles"."lock_version" = 1
```

> 楽観ロックも DB のロックを一切使わないわけではありません。最後の `UPDATE ... WHERE id = 1 AND lock_version = 1` を実行する**一瞬だけ**、PostgreSQL 側で「行ロック（排他ロック）」がかかります。この一瞬のロックにより、2つの更新が同時に `lock_version = 1` をすり抜けるのを防いでいます。

# おわりに

今回は、DBレベルのロックを土台に、アプリケーションレベルのロック(悲観ロック・楽観ロック)を整理しました。

- **DBレベルのロック**：「どの範囲に（行・ページ・テーブル）」「どんな制限で（排他・共有）」ロックをかけるかという物理的な仕組み
- **アプリレベルのロック**：DBのロックを事前に取りにいく「悲観ロック」と`lock_version` で更新時に検証する「楽観ロック」の２パターンがあります。
