# テスト方法 · 1.3.11

## 実行方法

Node.js 20以上。npm依存パッケージは不要。

```sh
npm run check
npm test
npm run build
```

実際に実行した環境・合格数・検証範囲は[検証結果](./TEST_RESULTS.md)を参照。過去版の数値を現行版の実績として扱わない。

重点回帰テストだけを実行する場合:

```sh
node --test tests/relay-refusals.test.js tests/publishing.test.js tests/feed-pagination.test.js tests/feed-boundaries.test.js tests/settings-batch.test.js tests/completeness.test.js tests/repository-regressions.test.js
```

拒否応答はCLOSED・OK・NOTICE、未対応kind・認証制約・レート制限、全拒否、他リレー成功、既存の未完了送信を含めて確認する。上下読み込みは連続押下、手動スクロール、応答待ち中のスクロール、失敗した最新取得、同秒の暗黙件数制限、読み込みと自作投稿の競合を確認する。`feed-pagination.test.js` は本体の処理を呼ぶ制御テストであり、ブラウザーのピクセル座標の実測とは区別する。

`npm run test:transport` は3台のlocalhostリレーを起動する。ネイティブWebSocket・本体の署名検証・実際のJSONフレームを使い、全送信先がEVENTを受け取るまでACKを保留して並行配信を検証する。公開リレーや実アカウントは使わない。Pythonの `websockets` と `cryptography` が必要。

`media-duplicates.test.js`と`post-actions.test.js`は、本体の描画クラスを限定的なDOM・イベントのフィクスチャで実行する。実ブラウザーのレイアウトや通信の代替とはしない。汎用経路でのkind:7送信拒否、通常投稿の継続、受信通知の取得は実際のSocial・Repositoryも使って確認する。

`reaction-replies.test.js`で通知への返礼を検査する。受信kind:7だけにボタンが付くこと、最後のe/pタグと所有者の判定、NIP-25の送信タグ、赤い送信済み表示、連打・タブ間・再読み込み時の重複抑止、保存失敗時の送信停止、未完了照合時の送信停止、同一署名イベントだけの再送、アカウント切替を重点的に確認する。テストには公開の署名済みフィクスチャと模擬リレーを使い、公開リレーへ実際のいいねを送信しない。

`npm run test:feed` はローカルリレー1台に接続し、実際の署名検証とフィードのボタン操作を通す。DOMは高さ固定の試験用実装。実際のブラウザーとレイアウトを確認するには `npm run test:browser:feed` を使う。

## フィードの実画面試験

Playwright、websockets、cryptography、テスト用ブラウザーを用意する。Firefox版はPlaywrightのFirefoxを使用する。Chromium版は `CHROMIUM_PATH` もしくはPATH上の `chromium` を使う。

```sh
python3 tests/browser_feed.py --firefox
python3 tests/browser_feed.py --firefox --legacy
python3 tests/browser_feed.py --firefox --legacy --narrow
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_feed.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_feed.py --legacy
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_feed.py --legacy --narrow
```

通常試験では先頭から1ピクセルだけスクロールした状態、途中を読んでいる状態、最新投稿がミュートされた状態で表示位置を確認する。`--legacy` は各回新しいブラウザープロファイルに旧設定80件とサイト指定30件を入れ、署名済み新着80件を読み込む。取得件数・表示件数・非表示件数、全IDの順序、ジャンプ時の追加通信を確認する。`--narrow` は幅360ピクセル・高さ740ピクセルとし、非表示の内訳が折り返す場合に同じ操作を繰り返す。各試験のリレーはローカルで動作し、公開リレーには接続しない。

## ブラウザーでの確認

Playwright、cryptography、Pillow、Chromiumが必要。

```sh
python3 -m pip install playwright cryptography pillow
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_content.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_reaction_replies.py
MIKERYAN_TEST_FAST=1 CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_persistence.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_audit.py
```

`browser_content.py`は画像・YouTube・X・Nostr参照・リポスト・引用、同一URLの投稿間表示、最大深度2、一投稿1枠、失敗時のリンク、後片付け、モバイル幅を検査する。実DOM・ネイティブES modulesを使うが、通信・保存・履歴・署名拡張・SHA・画像取得・外部フレームの通知は明示的なアダプターを使う。実サービスでの再生成功やCSPを保証するテストではない。

`browser_reaction_replies.py`は通知ハートの対象制限、送信状態、再読み込み、未完了送信の操作をローカルの試験データで確認する。実アカウントや公開リレーを使う統合試験とは区別する。

対応環境で実行すると、結果と画面キャプチャは`tests/output/`へ出力する。起動できなかった試験や構文検査だけで終わった試験は、ブラウザーでの合格に数えない。

## その他の同梱スイート

```sh
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_completeness.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_relationships.py
python3 tests/transport_integration.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_smoke.py
```

各スイートの実行有無は検証結果に記録する。`browser_offline.py`と`browser_navigation.py`は現行試験のハーネスを提供するが、この2つと`browser_profile.py`の古い直接実行部分は過去の自動取得仕様用。古い仕様の結果を現行版の合格数には含めない。

公開のテスト鍵は実アカウントやウォレットには使用しない。配布する`default.json`やユーザーの設定はテストで書き換えない。

## 初回取得と接続

```sh
node --test tests/cold-feed.test.js tests/profile-batching.test.js tests/down-view-speed.test.js
npm run benchmark:cold -- --baseline /path/to/1.3.10/mikeryan --samples 3 --jobs 1 --output docs/cold-benchmark.json
python3 tests/browser_preconnect.py
CHROMIUM_PATH=/usr/bin/chromium python3 tests/browser_preconnect.py --chromium
```

Playwright Firefox、websockets、cryptographyを使う。初回取得では、プロフィールの保存前と保存後を別々のタブで測る。各タブに新しいローカルリレーを用意し、取得前に接続や要求がないことを確認する。「下→下」「最新→下」の各クリックから最初の行、全対象行の追加、ボタンの再有効化までを分けて計測する。ログイン状態はテスト用公開鍵で再現する。

事前接続試験はハンドシェイクに500msの遅延を入れ、設定画面からオン・オフを変更して再読み込みする。クリック前の要求数、接続の再利用、取得ID、表示内容、高速化オフの送信間隔を確認する。いずれも外部接続は不要。

## 3操作の共通ベンチマーク

比較対象には1.3.10のソースZIPの展開先を指定する。現行版だけを測る場合は `--baseline` とその引数を省く。

```sh
node --test tests/down-view-speed.test.js tests/render-page.test.js tests/feed-profiles.test.js tests/relay-refusals.test.js
npm run benchmark:timeline -- --baseline /path/to/1.3.10/mikeryan --peers 1 --samples 5 --output docs/timeline-benchmark-results.json
npm run benchmark:timeline -- --baseline /path/to/1.3.10/mikeryan --peers 2 --samples 5 --output docs/timeline-benchmark-pair.json
npm run benchmark:feed -- --baseline /path/to/1.3.10/mikeryan --output docs/feed-benchmark-results.json
npm run benchmark:down -- --baseline /path/to/1.3.10/mikeryan --output docs/down-benchmark-results.json
```

`benchmark:timeline` は同じ署名済み30件を「下」「上」「最新」で読み、最初の新規行、全30件、ボタンの再有効化、認証結果保存の各時点を区別する。1台・2台ともメモリ上の模擬リレーを使い、外部には接続しない。実ブラウザーの描画は含まない。`--samples` は1〜99の奇数。各試行で最終ID・順序・ボタン状態を検査する。

## 「下」の個別試験

```sh
node --test tests/down-view-speed.test.js tests/feed-boundaries.test.js
npm run benchmark:down -- --baseline /path/to/1.3.10/mikeryan --output /tmp/down-counts.json
npm run benchmark:down-view -- --baseline /path/to/1.3.10/mikeryan --samples 5 --output /tmp/down-view.json
```

旧版ZIPの展開先を指定する。最初のベンチマークはリレー照会回数と取得IDを確認する。次のベンチマークは同一の署名済み投稿で最初の行追加と30件完了を区別する。要求間隔は本体の既定値を使い、NIP-05を無効にしたメモリ内の模擬リレーと簡易DOMで測定する。公開リレーの応答や画面の描画時間は含まない。NIP-05の遅延と、その間の取得・ミュート・画面変更は別途、応答完了を制御した自動テストで検査する。

## 通信ベンチマーク

```sh
node scripts/benchmark.mjs --output /tmp/mikeryan-traffic.json
node scripts/benchmark-persistence.mjs --output /tmp/mikeryan-persistence.json
node scripts/benchmark-feed.mjs --baseline /path/to/original/mikeryan
node scripts/benchmark-transport.mjs --baseline /path/to/original/mikeryan
node scripts/benchmark-verification.mjs --baseline /path/to/original/mikeryan
```

フィード比較は取得件数・リレー照会回数・IDの一致を測る。最後の2本は同じ署名済み公開フィクスチャで原版と現行版を比較する。原版は別の場所へ展開した1.3.6を指定する。ベースラインを省略すると現行版だけを測定する。通信ベンチマークは150msの試験用タイムアウトを使い、本番設定を変更しない。重複フレームの比較は原版の同じ署名検証関数を両版へ渡すため、暗号計算そのものの高速化と分離される。暗号計算ベンチマークは220件を毎回すべて再検証し、7回の中央値を記録する。公開ネットワークの速度や画面全体の表示時間を示す数値ではない。

通常フィードにいいね同期の問い合わせは追加しない。通知の明示読み込みでは返礼対象の既存いいねを照合し、新規送信の直前にも単一対象を全設定リレーで確認する。この通信をプロフィール装飾のREQや通常フィードの取得と区別して計数する。外部の旧版を`--baseline`で比較する場合、差には機能の追加・削除も含まれる。既存のTRAFFIC.mdと通信比較JSONは過去版の記録であり、現行版の削減率を示さない。
