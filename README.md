# kintai — シンプル勤怠記録アプリ (Cloudflare Workers + D1)

スタッフが配布された個人用URLからスマホで**ワンタップ出退勤**でき、店長はトークンで保護された
管理画面からスタッフ管理・月次CSV出力までを自分で回せる、軽量な勤怠記録 Web アプリ。
インストール不要・月0コスト（Cloudflare 無料枠）で動く補助ツールです（給与計算用ではありません）。

> **これは公開用にサニタイズしたポートフォリオ版です。** 実運用版に含まれていた実在の店舗名・
> スタッフ氏名・データベースID・本番URL・各種シークレットはすべて除去し、ダミーのサンプルデータ
> （`seed-sample.sql`）に置き換えてあります。

## 解決する課題

小規模店舗のオーナーが、アプリ導入や本格的な勤怠SaaSの契約・コストをかけずに、
アルバイト/パート向けの簡易な打刻と月次集計を運用したい——という不便を解消します。

- **スタッフ**：配布された個人用URL `/p/:token` を開き「出勤／退勤／休憩」をタップするだけ。
  インストール不要、ホーム画面に追加すれば1タップ運用。
- **店長**：トークン保護の `/admin` でスタッフ追加・時給/交通費設定・個人リンク発行・無効化/復帰・
  月次CSV出力（明細＋月次合計、支給目安・交通費込み、ExcelでもBOM付きで文字化けしない）。

打刻は**アペンドオンリー**で記録し、二重打刻・押し忘れは消さずに CSV の「状態」列で可視化する設計です。

## アーキテクチャ / 使用技術

- **Cloudflare Workers**（依存ゼロの Vanilla JS, ESM）— サーバーサイドレンダリング + 最小限の fetch POST
- **Cloudflare D1**（SQLite）— `employees` / `punches`（append-only）/ `settings` の3テーブル
- **Wrangler 4** — ローカル開発・デプロイ・D1マイグレーション
- **Vitest 4 + @cloudflare/vitest-pool-workers** — ユニット + Miniflare D1 統合テスト
- セキュリティ：SQLは全て `bind()` でパラメータ化、HTML出力は `esc()` でエスケープ、
  管理キーは D1 に保存しランタイムで照合（`ADMIN_TOKEN` は初回/復旧のブートストラップ専用）、
  スタッフ個人トークンは `crypto.getRandomValues` で生成

## Routes

| Method | Path | 説明 |
|---|---|---|
| `GET`  | `/p/:token` | スタッフ打刻ページ（出勤/退勤/休憩） |
| `POST` | `/api/punch` | 打刻を記録（`{token, action}`） |
| `GET`  | `/admin?key=...` | 管理：スタッフ追加・リンク発行・CSV |
| `GET`  | `/export?key=...&month=YYYY-MM[&view=both|detail|summary]` | 月次CSV（UTF-8 BOM付き） |

## Quickstart（ローカル + サンプルデータ）

```powershell
npm install
# ローカル D1 にスキーマとサンプルデータを投入
npx wrangler d1 execute kintai --local --file=schema.sql
npx wrangler d1 execute kintai --local --file=seed-sample.sql
npx wrangler dev
```

- スタッフ画面：`http://localhost:8787/p/sample-token-0001`
- 管理画面：`http://localhost:8787/admin?key=demo-admin-key`

## Deploy（PowerShell）

```powershell
npm install
npx wrangler d1 create kintai            # 出力された id を wrangler.jsonc の database_id に貼る
npx wrangler d1 execute kintai --remote --file=schema.sql
npx wrangler secret put ADMIN_TOKEN      # /admin と /export のブートストラップ/復旧キー
npx wrangler deploy
```

## Admin URL rotation

- 管理画面の「管理者URLを再発行」で新しい管理者URLを発行（旧URLは即時無効）。
- 以後は D1 に保存されたキーだけが有効。`ADMIN_TOKEN` は初回と復旧時のみ使われる。
- 新URLを紛失したら次で `ADMIN_TOKEN` が復活するので、そこから入って再発行し直す：
  `npx wrangler d1 execute kintai --remote --command "DELETE FROM settings WHERE key='admin_key'"`

## Test

```powershell
npm test            # vitest (ユニット + Miniflare D1 統合テスト)
```

## AI支援開発について

設計・レビューは人間、実装は AI（Claude Code）という役割分担で、`spec → plan → TDD実装` の
パイプラインで開発しました。機能ごとの設計仕様書と TDD タスク分解計画を [`docs/superpowers/`](docs/superpowers/)
に残しています（例：Webアプリ設計、休憩機能、管理者キー再発行）。LINE公式アカウントのリッチメニュー版
（[`richmenu/`](richmenu/) にアーカイブ）から Web アプリへピボットした経緯も仕様に記録しています。

## Notes

- 打刻はアペンドオンリー。二重打刻/押し忘れは削除せず、CSVの「状態」列で表面化させる。
- CSVの「支給目安」は概算（休憩・残業・端数処理なし）で、正式な給与計算ではない。
- 旧 LINE リッチメニューは `richmenu/` にアーカイブ（Webアプリ本体には含まれない）。

## License

[MIT](LICENSE)
