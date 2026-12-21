# Changelog

本プロジェクトのバージョン管理ルール（`vx.y-rz.w`）および Jujutsu (`jj`) 運用方針の詳細は [`docs/versioning.md`](./docs/versioning.md) を参照してください。

---

## 2026-12-21 — v0.15-r1.0 汎用 IC ピンラベル内側アライン修正

### 実施内容

- **汎用 IC ピンラベルの内側アライン対応** (`src/core/symbols.ts`, `src/canvas/renderer.ts`, `src/core/exporters/svg.ts`, `tests/generic_ic_spice.test.ts`):
  - `SymbolPrimitive`（`text`）に `align` プロパティを追加し、Canvas レンダラおよび SVG エクスポータが `resolveUprightTextAlign()` を通じて左右反転・回転時も含め常に IC 枠線の内側へ揃えて描画するように修正しました。

## 2026-12-21 — v0.15-r0.0 汎用 IC パッケージ素子（自由ピン配置）＆ SPICE `.SUBCKT` カスタムモデル読込対応

### 実施内容

- **汎用 IC パッケージ素子 `IC_GENERIC` の追加** (`src/core/types.ts`, `src/core/catalog.ts`, `src/core/symbols.ts`, `src/core/exporters/{circuitikz,typst}.ts`):
  - アナログ IC・計器パレットに自由ピン配置可能な矩形 IC シンボル（左/右/上/下 4 辺、ピン名・ピン番号、20px グリッド完全整列、本体サイズ自動／手動調整）を追加しました。
  - SVG / PNG / `CircuiTikZ` / Typst 出力に対応し、SPICE モデル未設定時はシミュレーション上「開放 ($R = \infty$)」として周辺回路をそのまま解析できます。
- **SPICE `.SUBCKT` パーサー＆MNA 展開エンジン** (`src/core/solver/spiceSubckt.ts`, `src/core/solver/{types,mna,netlist,index}.ts`, `tests/generic_ic_spice.test.ts`):
  - `.SUBCKT ... .ENDS`・`.MODEL`（`D`, `NPN`, `PNP`, `NMOS`, `PMOS`）・`.PARAM`・`+` 継続行・SPICE 接尾辞（`1m` / `1meg` 等）および代表素子 `R, C, L, V, I, E (VCVS), G (VCCS), D, Q, M, X (ネスト展開)` を既存 MNA ソルバ（DC / AC / 過渡）へ展開できるようにしました（未対応の独自ビヘイビア行は警告付きで安全にスキップ）。
- **インスペクタ UI** (`src/components/InspectorPanel.tsx`, `src/styles.css`):
  - IC サイズ設定、ピン追加・削除・順序変更・配置辺切替、SPICE ファイル読込（`.lib`/`.sub`/`.mod`/`.cir`）・テキスト貼付・複数 `.SUBCKT` 選択・ポートからのピン自動生成・ポート対応マッピングを追加しました。

## 2026-12-21 — v0.14-r0.0 電位ヒートマップ凡例追加・トラックパッド自動判別修正・解析パネル初期高さ調整

### 実施内容

- **トラックパッド／マウス自動判別の誤ズーム修正** (`src/core/wheelInput.ts`, `src/components/SchematicCanvas.tsx`, `tests/canvas_ux_heatmap.test.ts`):
  - 650 ms スティッキーなトラックパッドジェスチャ窓と離散マウスホイール刻み判定を導入し、トラックパッドでまっすぐ上下に速くパンした際に拡大縮小が混入する不具合を解消しました。
- **解析時の電位ヒートマップ凡例（カラーバー＋5点電圧軸）追加** (`src/core/heatmap.ts`, `src/canvas/renderer.ts`, `src/components/SchematicCanvas.tsx`, `src/styles.css`, `tests/canvas_ux_heatmap.test.ts`):
  - 配線着色（`mapVoltageToColor`）と凡例バーを同一の連続 5 アンカー補間スケールへ統一し、解析モードでヒートマップ有効時にキャンバス右上へカラーバーと電圧目盛り軸を表示するようにしました（ダーク／白紙ペーパー両テーマ対応）。
- **解析シミュレーションパネルの初期高さ調整** (`src/App.tsx`):
  - `simDockHeight` の初期値を画面高さの約 40%（240〜540 px）とし、ドラッグ上限も 65% へ拡張しました。

## 2026-12-20 — v0.13-r0.1 PWA アプリ名統一（`SchaltFlow Analog`）＆ SEO / AI 検索メタデータ追加

### 実施内容

- **PWA アプリ名の統一** (`public/manifest.webmanifest`):
  - `short_name` を `SF Analog` から `SchaltFlow Analog` へ変更し、Suite 全体で `SchaltFlow ***` 表記に統一しました。
- **SEO / AI 検索向けメタデータ追加** (`index.html`):
  - `<link rel="canonical">`、`robots` / `keywords`、`SoftwareApplication` JSON-LD 構造化データ、および JS 非実行クローラー向け `<noscript>` 概要を追加しました。

## 2026-12-20 — v0.13-r0.0 新規プロジェクト作成動線（4択保存確認モーダル）導入

### 実施内容

- **新規プロジェクト作成＋4択保存確認モーダル** (`src/core/projectLifecycle.ts`, `src/components/NewProjectModal.tsx`, `src/components/TopBar.tsx`, `src/App.tsx`, `src/store/useCloudSync.ts`, `tests/project_lifecycle.test.ts`):
  - ヘッダ右側に「新規プロジェクトを作成」ボタンを追加しました。
  - 未保存のローカル作業またはクラウド未同期変更がある場合は「アカウント同期して新規作成 / ローカル保存 (`.sfanalog.json`) して新規作成 / 破棄して新規作成 / キャンセル」の 4 択確認モーダルを提示し、クラウド同期済みかつ未編集時は確認を省いて即座に空の新規プロジェクトを作成します。

## 2026-12-19 — v0.12-r0.1 タッチ端末でのコンテキストメニュー外タップ閉じ対応

### 実施内容

- **タッチ端末コンテキストメニュー操作改善** (`src/components/ContextMenu.tsx`):
  - `SchaltFlow-Logic` と同様に `window` の `touchstart` イベントを監視し、スマホ／タブレットで素子や配線の長押しメニュー表示後にキャンバスの何もない箇所をタップして閉じられるように修正しました。
  - メニュー表示座標の左端／上端クランプ（`Math.max(8, ...)`）を追加しました。

## 2026-12-19 — v0.12-r0.0 アナログ×デジタル混在および制御ブロック線図シミュレーション（Stage 2C）

### 実施内容

- **アナログ×簡易デジタル論理ゲート混在モデル** (`src/core/solver/{control,netlist,mna,types,index}.ts`, `tests/solver_mixed_control.test.ts`):
  - 全 8 種論理ゲート（`LOGIC_AND`/`OR`/`NOT`/`NAND`/`NOR`/`XOR`/`XNOR`/`BUF`）を滑らかな閾値遷移＋出力インピーダンス付き MNA モデルとして統合し、アナログ RC 遅延や負荷と混在した DC / 過渡 / DC スイープ / AC 解析に対応しました。
- **制御理論ブロック線図ソルバ（ステップ応答・ボード線図・閉ループ・飽和）** (`src/core/solver/{control,netlist,mna,types,index}.ts`, `tests/solver_mixed_control.test.ts`):
  - `CTRL_SUM`・`CTRL_GAIN`・`CTRL_INTEGRATOR`・`CTRL_SATURATION`・`CTRL_BLOCK`（0〜2 次有理伝達関数パーサ＆状態空間コンパニオン台形積分・厳密 $H(j\omega)$ ボード線図・積分系 DC 定常偏差 0）を MNA に統合しました。
  - 制御ブロック線図・論理回路シートでは明示的な `GND` 記号なしでも暗黙基準ノード 0 でそのまま解析できるようにしました。
- **制御・混在向け UI / インスペクタ / サンプル整備** (`src/components/{InspectorPanel,SimulationDock}.tsx`, `src/store/useAnalogSimulation.ts`, `src/core/{types,samples}.ts`):
  - 折りたたみ「シミュレーション設定」に論理ゲート（$V_H$/$V_L$/$V_{\text{th}}$/$R_{\text{out}}$）および制御ブロック（ゲイン $K$・分子/分母係数・飽和下限/上限）の編集欄を追加しました。
  - ドックに制御向け時間・周波数プリセット（`0.5 s`〜`5 s`、`0.1 Hz – 100 Hz`）と制御シート切替時の自動レンジ選択を追加し、サンプル「フィードバック制御系」に PI 制御＋1次プラントの初期モデルをプリセットしました。

## 2026-12-18 — v0.11-r0.0 半導体非線形 MNA 解析・DC スイープ・小信号 AC 線形化（Stage 2B）

### 実施内容

- **非線形半導体モデル＆減衰ニュートン・ラフソン MNA ソルバ** (`src/core/solver/nonlinear.ts`, `src/core/solver/{mna,netlist,types,index}.ts`, `tests/solver_nonlinear.test.ts`):
  - ダイオード系（`DIODE` / `LED` / `SCHOTTKY_DIODE` / `PHOTODIODE` / 5mA 校正 `ZENER_DIODE`）、Level-1 Shichman-Hodges MOSFET（`MOSFET_N` / `MOSFET_P`）、簡易 Ebers-Moll BJT（`BJT_NPN` / `BJT_PNP`）、およびレール制限 `OPAMP` / `COMPARATOR` のコンパニオンモデルと解析的ヤコビアンを実装しました。
  - 0.65V ステップ制限付き減衰ニュートン・ラフソン法と Gmin ステッピング収束補助を DC 動作点・過渡解析・DC スイープに統合しました。
  - AC 周波数解析を DC 動作点ヤコビアンによる小信号線形化へ拡張し、MOSFET/BJT 増幅回路のボード線図計算に対応しました。
- **DC スイープ UI タブ・半導体インスペクタ設定・CMOS サンプルプリセット** (`src/components/SimulationDock.tsx`, `src/store/useAnalogSimulation.ts`, `src/components/InspectorPanel.tsx`, `src/core/types.ts`, `src/core/samples.ts`, `src/styles.css`):
  - シミュレーションドックに第 4 タブ `DC スイープ`（掃引電源選択・開始/終了値指定・1:1 `ResizeObserver` SVG XY プロット・ホバー読み取り）を追加しました。
  - インスペクタの折りたたみ「シミュレーション設定」に `Vz`・`Vth`/`Kp`/`λ`・`β`・レール電圧 `V+`/`V-` を追加し、サンプル「CMOS インバータ」に `V_{DD}=5V` と `V_{in}` 電源プリセットを設定しました。

## 2026-12-18 — v0.10-r0.2 シミュレーショングラフ 1:1 動的再描画および反転増幅サンプル既定入力源設定

### 実施内容

- **Tran / AC ボード線図 SVG の 1:1 実寸再描画** (`src/components/SimulationDock.tsx`, `src/styles.css`):
  - `preserveAspectRatio="none"` による固定 `viewBox` 伸縮を廃止し、`ResizeObserver`（`usePlotBoxSize`）でドック実寸を計測して 1:1 ピクセル座標で再描画するようにしました。パネル高さ・幅を変更しても軸ラベルやホバー点が歪みません。
- **サンプル「反転増幅回路」の `V_{in}` 初期入力源設定** (`src/core/samples.ts`, `tests/solver.test.ts`):
  - ポート外観を保ったまま `V_{in}` に `portMode: 'source'`（DC `1V` / AC `1V∠0°`）を初期設定し、サンプルを開いてそのまま「解析」を押すだけで動作点・ボード線図を確認できるようにしました。

## 2026-12-18 — v0.10-r0.1 キャンバスコンテナ高さ崩れ修正（シミュレーションドック併用レイアウト）

### 実施内容

- **キャンバス表示領域の Flex レイアウト修正** (`src/styles.css`):
  - `.canvas-stage-slot` に `display: flex; width: 100%; min-width: 0; min-height: 0;`、`.canvas-container` に `width: 100%; height: 100%;` を明示し、下部ドック併用時・非表示時いずれでもキャンバスが高さ 0 に潰れず全領域へ描画されるよう修正しました。

## 2026-12-18 — v0.10-r0.0 リアルタイム線形 MNA シミュレーション（Stage 2A：DC 動作点・過渡波形・AC ボード線図）

### 実施内容

- **DOM 非依存 Pure TS MNA ソルバ基盤の TDD 実装** (`src/core/solver/{types,valueParser,netlist,linear,mna,index}.ts`, `tests/solver.test.ts`):
  - `10k\Omega`, `100\mu F`, `4.7mH`, `3.3V` 等の TeX／SI 接頭辞パーサ＆フォーマッタを実装。
  - 端子 `PinRef`・幾何 T 字交点・同名 `NET_LABEL`・全 `GND` 系（ノード 0 統一）・`VCC` レール・`PORT`（観測プローブ / 仮想入力源）を統合する Union-Find ネットリスト抽出器と回路診断（GND 欠落・Stage 2B/2C 未対応素子通知）を実装。
  - 実数／複素数 LU 分解による **DC 動作点 (OP)**・**過渡解析 (Tran：初段後退オイラー＋台形法)**・**AC 小信号周波数特性 (Bode 線図)** に対応（R/L/C・ポテンショメータ・スイッチ・独立電圧/電流源・理想オペアンプ・バッファ・電圧/電流計）。
- **作図モード保護＋シミュレーション UI 統合** (`src/components/TopBar.tsx`, `src/components/SimulationDock.tsx`, `src/components/InspectorPanel.tsx`, `src/components/SchematicCanvas.tsx`, `src/canvas/renderer.ts`, `src/store/useAnalogSimulation.ts`, `src/App.tsx`, `src/styles.css`):
  - TopBar に `作図 | 解析` セグメント切替を追加し、デフォルト作図モードと SVG/TeX/Typst 出力の品質を維持したまま解析モードへ切替可能にしました。
  - 解析モード時の配線電圧ヒートマップ色分け・ノード電位バッジ・クリックプローブ選択、折りたたみ「シミュレーション設定」インスペクタ、およびリサイズ可能な下部ドック（DC 動作点表・ホバー計測付きオシロスコープ＆AC ボード線図）を実装しました。
- **設計ドキュメント整備** (`docs/simulation.md`, `docs/index.md`, `docs/scope.md`):
  - Stage 2A〜2C のシミュレーション設計書を追加し、OKF インデックスおよびスコープ定義を更新しました。

## 2026-12-11 — v0.9-r1.3 ExportModal コピーボタン表記の明確化（SVG / LaTeX / Typst）

### 実施内容

- **コピーボタン表記と通知文言の明確化** (`src/components/Modals.tsx`):
  - エクスポートモーダルの「コードをコピー」ボタンを選択中タブに応じて `SVGコードをコピー` / `LaTeXコードをコピー` / `Typstコードをコピー` へ明確化し、コピー完了通知も対象形式に合わせて表示するようにしました。

## 2026-12-11 — v0.9-r1.2 ExportModal「中央に戻す」ボタン配置改善・スライダー数値幅安定化

### 実施内容

- **「中央に戻す」ボタンの配置再設計とコントロールバーのガタつき解消** (`src/components/Modals.tsx`, `src/styles.css`, `src/core/exporters/svg.ts`, `tests/core.test.ts`):
  - 拡大縮小やドラッグ操作時に余白バーが改行・復帰して上下に揺れる問題を解消するため、「中央に戻す」ボタンを `.export-controls-bar` からプレビュー直上の `.export-frame-meta` 右端へ移設し、切り抜きモード中は常設（未変更時は `disabled`）としました。
  - スライダー数値表示（`拡大`・`線幅`・`余白`）に `font-variant-numeric: tabular-nums` を適用し、値変更時の横幅ブレを防止しました。

## 2026-12-11 — v0.9-r1.1 ExportModal 動的縦伸縮・自動アスペクト比出力範囲プレビュー対応

### 実施内容

- **アスペクト比「自動」時の出力範囲プレビュー対応** (`src/core/exporters/svg.ts`, `src/components/Modals.tsx`, `tests/core.test.ts`):
  - `aspectRatio: 'auto'` 時にも `exportSheetToCropPreviewSvg` で出力境界の破線枠（`vector-effect="non-scaling-stroke"`）と外側マスク領域を描画し、余白（`padding`）を含めた実際の出力範囲を視覚的に確認できるようにしました（書き出し本体の `exportSheetToSvg` はクリーンなまま維持）。
- **ExportModal の動的サイズ伸縮とピンチズーム保護** (`src/core/exporters/svg.ts`, `src/components/Modals.tsx`, `src/styles.css`, `tests/core.test.ts`):
  - `.export-modal` の固定高さ指定を撤廃し、回路サイズやアスペクト比プレビューに合わせて `computeExportPreviewSize` で算出した寸法へモーダルが動的に上下伸縮するようにしました。
  - `resolveExportModalViewport` でレイアウトビューポートのみを参照し、`window.visualViewport` のリサイズ監視を外すことで、ピンチアウト／ピンチイン時にプレビューが縮小されず拡大前の UI をそのまま引き継ぐようにしました。

## 2026-12-11 — v0.9-r1.0 エクスポート Crop 初期全体収容調整・クラウド同期動線刷新・タッチ端末向け Portal ポップオーバー対応

### 実施内容

- **エクスポート「切り抜き (Crop)」の初期フレーム改善** (`src/core/exporters/svg.ts`, `src/components/Modals.tsx`, `tests/core.test.ts`):
  - アスペクト比を「自動」以外にして「切り抜き (Crop)」を選んだ際、初期倍率 (`1.0x`) では選択した比率の枠内に回路図全体がぴったり収まる状態から開始し、そこから拡大（`0.5x〜3.0x`）・ドラッグ移動で自由にトリミングできるよう修正しました。
- **非侵入型クラウド保存動線＆タッチ操作対応** (`src/core/cloudSync.ts`, `src/store/useCloudSync.ts`, `src/components/CloudSyncUi.tsx`, `src/App.tsx`, `src/styles.css`, `tests/cloud_sync.test.ts`):
  - 自動モーダル（`CloudImportPromptModal`）を廃止し、未連携ドットバッジ＋メニュー先頭の「このプロジェクトをクラウドへ保存」から任意タイミングで保存できる動線へ統一しました。
  - `.cloud-popover` を `createPortal(..., document.body)` 描画・`pointerdown` 対応・タッチシート表示化し、モーダルフッター配置も `SchaltFlow-Logic` と統一しました。

## 2026-12-10 — v0.9-r0.0 SchaltFlow Hub クラウド同期統合（自動保存・楽観的ロック 3 択競合解決・初回インポート提案・アカウントメニュー）

### 実施内容

- **DOM 非依存クラウド同期クライアント＆状態機械を TDD 実装** (`src/core/cloudSync.ts`, `tests/cloud_sync.test.ts`):
  - `/api/me` セッション確認（未ログイン・オフライン・スタンドアロン開発時でも Local-First で透過動作）、`?project=<id>` URL 解析・書き換え、2.5 秒デバウンス自動保存、オフライン `dirty` 保持＆オンライン復帰リトライ、タブ復帰時 (`visibilitychange`) リビジョン確認、409 競合 3 択解決（クラウド最新版を読込 / この端末で上書き / 別名で新規保存）を実装しました。
- **React 同期フック・TopBar 並び順統一＆即時ツールチップ・モーダル統合** (`src/store/useCloudSync.ts`, `src/store/useSchematicStore.ts`, `src/components/CloudSyncUi.tsx`, `src/components/TopBar.tsx`, `src/App.tsx`, `src/styles.css`):
  - ヘッダー左に SchaltFlow ダッシュボード (`/`) への戻りボタン、右側に同期ステータス・アカウントメニューを追加し、右側グループの並び順を `SchaltFlow Logic` と統一したアイコンのみ＋ホバー即時ツールチップ (`data-tooltip`) 構成へ刷新しました。
  - 競合解決モーダルおよび初回サインイン時のローカルプロジェクトクラウド保存提案モーダルを追加しました。
- **PWA オフライン対応 (`/analog/` スコープ)** (`public/sw.js`, `public/manifest.webmanifest`, `public/_headers`, `public/favicon-32.png`, `public/apple-touch-icon.png`, `public/icon-192.png`, `public/icon-512.png`, `index.html`, `src/main.tsx`):
  - `/analog/` 配下に厳密限定した Service Worker (`sw.js`、`/` や `/api/*` は非介入) と PNG アプリアイコン一式を追加し、オフライン起動・ホーム画面インストールに対応しました。

## 2026-12-10 — v0.8-r0.1 OGP プレビュー画像 (`og-image.png`) を SchaltFlow Analog デザインへ刷新

### 実施内容

- **OGP プレビュー画像の刷新** (`public/og-image.png`, `index.html`):
  - ブランド表記を `SchaltFlow Analog`、ウィンドウタイトルを `inverting_amp.sfanalog • IEC / JIS` へ刷新した 1200×630 24-bit RGB sRGB PNG へ差し替え、`og:image` / `twitter:image` のキャッシュバスト (`?v=3`) を更新しました。

## 2026-12-10 — v0.8-r0.0 SchaltFlow Analog リブランド・`/analog/` サブパス配信対応・`.sfanalog.json` 拡張子・GitHub Issue フィードバック導線追加

### 実施内容

- **SchaltFlow Analog リブランド＆単一サブドメイン (`/analog/`) サブパス配信対応** (`wrangler.jsonc`, `vite.config.ts`, `package.json`, `index.html`, `public/manifest.webmanifest`, `public/_headers`, `src/components/TopBar.tsx`, `src/core/exporters/circuitikz.ts`, `src/core/exporters/typst.ts`):
  - Worker 名を `schaltflow-analog` に変更し、`assets.base_path = "/analog"` および Vite `base: '/analog/'`（開発時 `/api` プロキシ設定含む）へ対応しました。
  - 同一オリジン配下（`https://schaltflow.arrow-xt.com/analog/`）で他アプリと競合しないよう、`localStorage` キーを `schaltflow-analog:*` へ名前空間分離し、PWA マニフェストの `id` / `start_url` / `scope` を `/analog/` へ統一しました。
  - OGP / Twitter Card メタタグおよび CircuiTikZ / Typst 出力コメントを `SchaltFlow Analog` へ更新しました。
- **プロジェクト保存拡張子の刷新と後方互換維持** (`src/store/useSchematicStore.ts`, `src/components/TopBar.tsx`):
  - 保存時の拡張子を `.sfanalog.json` へ刷新し、読込では旧 `.lacirc.json` も引き続き開ける後方互換を維持しました。
- **GitHub Issue フィードバック・不具合報告導線の追加** (`src/core/feedback.ts`, `src/components/TopBar.tsx`, `src/App.tsx`, `.github/ISSUE_TEMPLATE/`, `tests/core.test.ts`):
  - 上部ツールバーにフィードバックボタンを追加し、アプリバージョン・OS/ブラウザ大分類・画面サイズ／向き／DPR・PWA/UI モード・ポインタ／タッチ／入力モード・規格／テーマ／配線設定（個人情報なし）を自動入力した `jj1urg/SchaltFlow-Analog` の Issue 作成画面を別タブで開けるようにしました。
  - `.github/ISSUE_TEMPLATE/`（`bug_report.yml`, `feature_request.yml`, `config.yml`）を整備しました。
- **ドキュメント・ワークスペースガイド更新** (`AGENTS.md`, `README.md`, `docs/index.md`, `docs/architecture.md`):
  - `SchaltFlow-Suite` 3 リポジトリ構成・新ドメイン URL・サブパス運用ルールを反映しました。

## 2026-12-08 — v0.7-r0.0 配線の線種切替（実線 / 破線 / 点線）に対応

### 実施内容

- **配線の破線・点線表示（省略・補助線表現）を追加** (`src/core/types.ts`, `src/canvas/renderer.ts`, `src/store/useSchematicStore.ts`):
  - `Wire` に `lineStyle?: 'solid' | 'dashed' | 'dotted'` を追加し、90° 角ばった直交配線を維持したまま省略表示の破線・点線を描画できるようにしました。
  - 複数配線の同時選択時の一括変更（1 回の Undo で戻せるトランザクション）や、フローティング配線の結合時の線種引き継ぎにも対応しています。
- **インスペクタ・右クリックメニュー操作 UI** (`src/components/InspectorPanel.tsx`, `src/components/ContextMenu.tsx`, `src/App.tsx`):
  - 配線プロパティに「線種 (実線 / 破線 / 点線)」セレクトを追加し、複数選択時には「実線 / 破線 / 点線」の一括切替ボタンを表示します。
  - 配線右クリックメニューにも「破線 (省略) に切替 / 実線に戻す」を追加しました。
- **SVG / CircuiTikZ / Typst 出力およびテスト対応** (`src/core/exporters/svg.ts`, `src/core/exporters/circuitikz.ts`, `src/core/exporters/typst.ts`, `tests/core.test.ts`, `docs/features.md`):
  - SVG (`stroke-dasharray`), CircuiTikZ (`\draw[dashed]` / `\draw[dotted]`), Typst (`stroke: (dash: "dashed" | "dotted")`) の全出力形式に一貫反映し、ユニットテストを追加しました。

## 2026-12-07 — v0.6-r1.0 加算器 (`⊕`) の全面クロス描画化および出力辺の常時表示改善

### 実施内容

- **加算器 (`DSP_ADDER`) の全面 `+` クロス化** (`src/core/symbols.ts`):
  - 中央の `+` を円周端（`-r .. +r`, 線幅 `1.05`）まで伸ばし、乗算器 (`DSP_MULTIPLIER`, `⊗`) と統一感のある全面クロス形状へ刷新しました。
- **一部入力のみ接続時でも出力辺を常時表示** (`src/core/symbols.ts`, `tests/core.test.ts`):
  - `DSP_ADDER`・`DSP_MULTIPLIER`・`CTRL_SUM` において、入力辺が 1 本以上接続された状態でも出力設定 (`sign === 'out'`) のリード線を非表示にせず常に表示し、出力方向が一目で分かるように改善しました。

## 2026-12-07 — v0.6-r0.0 新カテゴリ「信号処理・RTL (DSP / データパス)」および 7 素子（加算器 `⊕`・乗算器 `⊗`・遅延 `z^{-1}`・間引き・補間・台形 MUX・レジスタ）を追加

### 実施内容

- **独立カテゴリ「信号処理・RTL (DSP / データパス)」(`dsp_rtl`) を新設し、全 7 素子を追加（65 → 72 素子）** (`src/core/types.ts`, `src/core/catalog.ts`, `src/core/symbols.ts`, `src/core/labelLayout.ts`, `src/components/InspectorPanel.tsx`):
  - **演算器 (`dsp_ops`)**:
    - **加算器 (`DSP_ADDER`)**: 円内 `+` (`⊕`)、未接続端子自動非表示、各辺の役割・減算 `−` マーク・入力矢印 ON/OFF 切替対応。
    - **乗算器 / ミキサ (`DSP_MULTIPLIER`)**: 円内 `×` (`⊗`)、未接続端子自動非表示、入力矢印 ON/OFF 切替対応（DSP 乗算器・RF 周波数ミキサ兼用）。
  - **遅延・レート変換 (`dsp_delay`)**:
    - **遅延ブロック (`DSP_DELAY`)**: 正方形ブロック中央に TeX 数式 `z^{-1}` を描画（`z^{-N}`, `D` 等へ自由編集可）。
    - **間引き器 (`DSP_DOWNSAMPLE`, `↓M`)** / **補間器 (`DSP_UPSAMPLE`, `↑L`)**: シャープな縦矢印＋倍率数式をブロック内に描画。
  - **RTL データパス (`rtl_datapath`)**:
    - **マルチプレクサ (`RTL_MUX`)**: 台形 2:1 / 4:1 切替・選択線 (`SEL`) 上下辺切替対応。
    - **レジスタ / D-FF (`RTL_REG`)**: クロックエッジ三角付き長方形、`Q̄`（反転出力）・`R`（リセット）・`EN`（イネーブル）端子を個別切替可。
- **パレットサムネイル・SVG / CircuiTikZ / Typst エクスポート・テスト拡充** (`src/core/exporters/svg.ts`, `src/core/exporters/circuitikz.ts`, `src/core/exporters/typst.ts`, `tests/core.test.ts`, `docs/features.md`):
  - 全 7 素子のパレットアイコン描画・CircuiTikZ (`adder`, `mixer`, `muxdemux`, `flipflop D` 等)・Typst 出力に対応し、全 72 素子の 20px グリッド整列および 8 方向ラベル非重なりを含むユニットテストを追加しました。

## 2026-12-05 — v0.5-r0.0 集積回路 (IC) 向け NMOS/PMOS 表記（丸囲み省略・連続チャネル・独立バックゲート 4 端子 / バックゲート省略 3 端子）＆電源レール「水平バー + 白丸」追加

### 実施内容

- **集積回路向け NMOS / PMOS シンボル表記を拡充** (`src/core/types.ts`, `src/core/catalog.ts`, `src/core/symbols.ts`, `src/components/InspectorPanel.tsx`, `src/core/exporters/circuitikz.ts`):
  - `mosfetStyle` により従来の標準 3 端子 (`discrete`) に加え、集積回路図で多用される **連続チャネル（S-B-D 一体線）・丸囲み省略** の 3 表記を切り替え可能にしました：
    - **IC 4 端子 (`ic-4pin`)**: バックゲート (`B`) が右側 `(dx: +40, dy: 0)` に独立端子として生え、配線接続および CircuiTikZ の `bulk` オプション出力に対応します。
    - **IC 3 端子 (`ic-3pin`)**: バックゲート線を省略し、ソース枝に電流方向矢印（NMOS 外向き / PMOS 内向き）を配置する Razavi / Sedra-Smith 準拠表記。
    - **デジタル CMOS (`ic-digital`)**: バックゲート省略・PMOS ゲート白丸反転バブル付きの簡潔表記。
  - `mosfetCircle` (`auto` / `hide` / `show`) により、丸囲み（外円）の表示・省略を個別に切り替えられます。
- **電源レール (`VCC`) に「水平バー + 白丸 (`bar-circle`)」スタイルを追加** (`src/core/types.ts`, `src/core/symbols.ts`, `src/components/InspectorPanel.tsx`):
  - 水平バーと白丸を同時描画する IC 電源レール記号を追加しました（バーを白丸の外周で分割描画しているため、透過背景 SVG でも白丸内に線が透けません）。
- **ユニットテスト・仕様書更新** (`tests/core.test.ts`, `docs/features.md`):
  - IC 4 端子バックゲートピンのグリッド整合・各 MOSFET スタイル・外円切替・CircuiTikZ `bulk` 出力・VCC `bar-circle` 描画のテストを追加しました。

## 2026-12-04 — v0.4-r2.0 ブロック線図加え合わせ点の丸縮小・ベクタ `+/−` 描画化・負入力黒塗り象限スタイル追加

### 実施内容

- **加え合わせ点 (`CTRL_SUM`) のプロポーションと極性視認性を大幅改善** (`src/core/symbols.ts`, `src/core/types.ts`, `src/core/catalog.ts`, `src/components/InspectorPanel.tsx`):
  - 丸の半径をブロック高さ (`44px`) と調和するサイズへ縮小しました（`plain`: `r=13 → 9.5`, `cross`: `r=16 → 13`, `shaded`: `r=10.5`）。
  - 極性記号 `+` / `−` をテキストの ASCII ハイフン描画から **均等幅・均等線幅のベクタ線分描画** へ刷新し（外側 `8.8px` 幅、90°/270° 回転時も水平 `−` を維持）、縮小してもマイナスが埋もれずくっきり視認できるようになりました。
  - JIS / 制御工学教科書の定番表現である **「負入力の黒塗り象限 (`shaded`)」** スタイルをインスペクタの見た目切替へ追加しました（`−` 入力側の 90° 扇形を黒塗り描画）。
- **ユニットテスト・仕様書更新** (`tests/core.test.ts`, `docs/features.md`):
  - 小型円・ベクタ `+`/`−` 線分・黒塗り象限スタイルの検証を追加しました。

## 2026-12-04 — v0.4-r1.0 実描画プリミティブ基準のラベルクリアランス導入（独立電流源の右矢印重なり等の全素子ラベル干渉を解消）

### 実施内容

- **実描画記号ジオメトリに基づくラベル配置エンジンへ刷新** (`src/core/symbols.ts`, `src/core/labelLayout.ts`, `src/canvas/renderer.ts`, `src/core/exporters/svg.ts`):
  - `computeSymbolVisualExtents` を `src/core/symbols.ts` に追加し、単一ソース `buildSymbolPrimitives` から選択規格・スタイル設定・回転 (`0/90/180/270°`)・反転 (`flipX`/`flipY`)・接続ピン状態を反映した正確な上下左右の描画範囲と各プリミティブ矩形を算出するようにしました。
  - `computeComponentLabels` が従来の固定オフセット（例：電源類の `padX = 28` や `bounds.height / 2 + 4` による上側詰まり）ではなく、実描画端からの明確なクリアランス（水平 `7px`・垂直 `6px` ＋テキストの `ascent`/`descent` 考慮・斜め 4 方向の象限別突起回避）を使うように改善しました。
  - これにより、**独立電流源 (`CURRENT_SOURCE`) の右側ラベルが IEC 方向矢印や二重丸矢印と重なる問題** をはじめ、`LDR` / `LED` / `PHOTODIODE` の光矢印、`THERMISTOR` の `+t°` 注記、`VARIABLE_*` / `TRIMMER_*` / `PUSH_BUTTON`、`SPEAKER`、`BJT` / `MOSFET` / `JFET`、`VOLTAGE_ARROW` の `±` 極性マークなど、非対称・突起を持つ全素子・全 8 方向でのラベル干渉を一括解消しました。
- **全素子総当たり回帰テスト追加** (`tests/core.test.ts`):
  - 独立電流源の各スタイル（`iec-bar` / `double-circle`）・左右反転・90° 回転での矢印クリアランス検証、および全カタログ素子 × 全 3 規格 (`iec` / `ieee` / `jis-legacy`) × 全 8 方向でラベル矩形が記号プリミティブ矩形と重ならないことを検証するテストを追加しました。

## 2026-12-04 — v0.4-r0.0 記号名・定数(Value)の TeX 数式記法を大幅拡充（根号・分数・ネスト添字・アクセント・全ギリシャ文字・工学記号）

### 実施内容

- **DOM 非依存の TeX 数式 AST パーサ & 統一ベクタレイアウトエンジン導入** (`src/core/mathLabel.ts`):
  - 再帰下降パーサ (`parseMathAst`) と純粋レイアウトエンジン (`layoutMathLabel`) を実装し、以下の TeX 記法に完全対応しました：
    - 平方根・$n$乗根: `\sqrt{2}`, `\sqrt{LC}`, `\sqrt[3]{2}`（ヴィンキュラム横線付きベクタ根号描画）
    - 縦組み分数: `\frac{1}{sC}`, `\frac{1}{2\pi\sqrt{LC}}`, `\dfrac`, `\tfrac`
    - ネスト＆同時上付き・下付き: `V_{DD}^+`, `V_{\mathrm{in}}`, `e^{-j\omega t}`, `R_1^2`
    - アクセント・修飾: `\overline`, `\bar`, `\underline`, `\hat`, `\tilde`, `\vec`, `\dot`, `\ddot`（従来の `~{RST}` も完全互換）
    - 書体・関数: `\mathrm`, `\text`, `\mathbf`, `\mathit`, `\sin`, `\cos`, `\tan`, `\log`, `\ln`, `\exp` 等
    - 全ギリシャ文字大小・工学記号: `\alpha`〜`\Omega`、`\parallel`, `\angle`, `\perp`, `\approx`, `\neq`, `\to`, `\Rightarrow`, `\left(..\right)`, スペース（`\,`, `\quad` 等）、外側 `$...$` ラッパー許容
  - LaTeX (`formatLabelForLatex`) および Typst (`formatLabelForTypst`) 変換も AST ベースへ刷新し、`\sqrt{2}` → `$sqrt(2)$` / `\sqrt[3]{2}` → `$root(3, 2)$` / `\frac{a}{b}` → `$frac(a, b)$` 等へ正確にエクスポートできます。
- **Canvas 2D / SVG / ラベル配置 / インスペクタ UI の統合** (`src/canvas/renderer.ts`, `src/core/exporters/svg.ts`, `src/core/labelLayout.ts`, `src/components/InspectorPanel.tsx`):
  - Canvas 描画と SVG 出力の双方を `layoutMathLabel` 駆動へ統一し、根号・分数・アクセントの見た目を一致させました。また SVG バウンディングと 2 行ラベル行間が分数等の高さに自動追従します。
  - インスペクタの数式チップを拡充（`Ω`, `μ`, `π`, `ω`, `√{}`, `a/b`, `_{}`, `^{}`, `x̄`, `±`, `∥`, `∠`）し、記号名 (`RefDes`)・定数 (`Value`) のどちらのフォーカス欄にもカーソル位置へ直接挿入できるよう改善しました。
- **ユニットテスト拡充・仕様書更新** (`tests/core.test.ts`, `docs/features.md`):
  - 根号・分数・ネスト添字・アクセント・工学記号・SVG ベクタ出力・行間自動拡張のテストを追加しました。

## 2026-12-04 — v0.3-r0.2 OGP プレビュー画像 (`og-image.png`) 作成・OGP メタタグおよび配信ヘッダ整備

### 実施内容

- **LogicFlow と統一感のある OGP プレビュー画像を作成** (`public/og-image.png`):
  - 1200×630 の 24-bit RGB sRGB PNG（透過なし）として、左側に `LogicFlow Analog` ブランドロゴ・タグライン・出力フォーマット 4 ピル（`SVG` / `PNG` / `LaTeX` / `Typst`）、右側に紙面モードの IEC/JIS 正三角形オペアンプ反転増幅回路（シャープ 90° 配線・数式ラベル・ゲイン式注釈）と `CircuiTikZ` コードプレビューを配置した画像を生成しました。
- **OGP / Twitter Card メタタグおよび配信ヘッダ整備** (`index.html`, `public/_headers`):
  - `index.html` に公開ドメイン `https://logicflow-analog.arrow-xt.com/` 向けの Open Graph (`og:url`, `og:image`, `og:image:secure_url`, `og:image:type`, `og:image:width/height/alt`) および Twitter / X Card (`summary_large_image`) を追加しました。
  - Cloudflare Workers Assets 向けに `public/_headers` を配置し、`/og-image.png`・`/favicon.svg`・`/manifest.webmanifest` の `Content-Type` / `Cache-Control` / `Access-Control-Allow-Origin` を設定しました。

## 2026-12-04 — v0.3-r0.1 `LogicFlow-Suite.code-workspace` 運用向けにワークスペース連携ルールを `AGENTS.md` へ追記

### 実施内容

- **マルチリポジトリワークスペース連携ルールの追記** (`AGENTS.md`):
  - `LogicFlow-Suite.code-workspace` 移行に伴い、`LogicFlow-Analog/AGENTS.md` へ新セクション「7. LogicFlow-Suite ワークスペース連携（マルチリポジトリ運用）」を追加しました。
  - 開発の中心リポジトリ `../LogicFlow/` とのワークスペース構成、UX 同期方針、各サブディレクトリ単位での VCS 操作、および両リポジトリの人間専用ファイル保護を明記しました。

## 2026-12-04 — v0.3-r0.0 回路記号大幅拡充・サブカテゴリ導入・電圧矢印・8近傍ラベル・正三角形/JIS四角オペアンプ・加え合わせ点刷新・SVG/PNGアスペクト比＆切り取りプレビュー対応

### 実施内容

- **パレット構成刷新・サブカテゴリ導入＆記号大幅拡充（35→65 素子）** (`src/core/catalog.ts`, `src/core/symbols.ts`, `src/components/ComponentPalette.tsx`, `src/core/exporters/`):
  - **「端子・ラベル・注釈」カテゴリを最上位** へ移動し、**電圧矢印 (`VOLTAGE_ARROW`)**（弧状／直線片矢印／両端矢印・長さ可変・先端 `+`/根元 `−` 極性表示対応）およびテストポイント (`TEST_POINT`) を追加しました。
  - パレットに **サブカテゴリ階層**（例: `受動素子 > 抵抗 > {抵抗器, 可変抵抗, 半固定抵抗, 摺動抵抗, サーミスタ, 光導電セル}` 等）とサブカテゴリ名検索を導入しました。
  - 慣習図を含む新記号を多数追加：直流電池 (`BATTERY`：単セル/組電池の長さの異なる平行線)、直流電圧源 (`DC_VOLTAGE`) の円形/単セル/組電池スタイル切替、独立電流源 (`CURRENT_SOURCE`) の二重丸慣習図切替、パルス電圧源、信号接地（三角アース）、可変抵抗／半固定抵抗／サーミスタ／LDR、可変・半固定コンデンサ、鉄心入り／可変インダクタ、SPDT 切替スイッチ、押しボタン (NO/NC)、水晶振動子、ランプ、スピーカ、フォトダイオード／可変容量／トンネルダイオード、N/P チャネル JFET、サイリスタ (SCR)、コンパレータ、バッファ増幅器、抵抗計・電力計・オシロスコープ、XNOR ゲート、積分器／飽和要素／引き出し点。
- **ブロック線図加え合わせ点 (`CTRL_SUM`) の見た目刷新＆未接続端子自動非表示** (`src/core/symbols.ts`, `src/canvas/renderer.ts`, `src/core/exporters/svg.ts`, `src/components/InspectorPanel.tsx`):
  - シート上の配線接続状態 (`buildConnectedPinMap`) と連動し、**未接続の端子リード線（サンプルにおける上端子など）を自動非表示** にしました（編集中はピンガイド点からいつでも接続可能）。
  - デフォルトの見た目を JIS／制御工学教科書標準の **「白丸 + 入力矢印 + 矢印のそば（外側）に `+` / `−`」** スタイル (`plain`) に刷新し、従来の円内 `×` スタイル (`cross`) や矢印表示の有無・4辺の入力/出力役割をインスペクタから切替可能にしました。
- **オペアンプ正三角形化 & JIS/IEC 四角形記号対応** (`src/core/symbols.ts`, `src/components/InspectorPanel.tsx`):
  - オペアンプ (`OPAMP`) およびコンパレータ (`COMPARATOR`) の三角形を均整の取れた **正三角形**（辺長 76 / 高さ 65.82）へ刷新し、あわせて **JIS C 0617 / IEC 60617 準拠の長方形（`∞` 記号付き）** への切替オプションを追加しました。
- **8 近傍ラベル配置 & 3×3 コンパスピッカー** (`src/core/types.ts`, `src/core/labelLayout.ts`, `src/components/InspectorPanel.tsx`):
  - ラベル配置を従来の 4 近傍から **8 近傍**（上・右上・右・右下・下・左下・左・左上 + 自動/非表示）へ拡張し、インスペクタに直感的な 3×3 方位ピッカーを追加しました。
- **SVG / PNG エクスポートのアスペクト比選択 & 切り取りプレビュー** (`src/core/exporters/svg.ts`, `src/components/Modals.tsx`, `src/styles.css`):
  - デフォルトの「自動（回路図にフィット）」を維持しつつ、`16:9` / `4:3` / `3:2` / `1:1` / `4:5` / `3:4` / カスタム比率と収め方（切り抜き / 余白追加）を選択可能にしました。
  - プレビュー画面上で **切り取られる枠外領域を半透明暗幕マスク＋破線フレームでリアルタイム可視化** し、切り抜きモードではプレビュー上のドラッグ操作と拡大スライダーで出力範囲を自由に微調整できます。

## 2026-12-04 — v0.2-r1.0 タッチ／トラックパッド慣性スクロール時の前後振動バグを修正

### 実施内容

- **慣性スクロール中に移動方向へ往復振動する不具合を修正** (`src/components/SchematicCanvas.tsx`):
  - React の再レンダリングごとに古い `vp` state で `vpStateRef.current` を上書きしていた処理を削除し、`vpStateRef` をビューポートの単一の正（Single Source of Truth）として維持するように修正しました。
  - `startInertia` 内の rAF ループから `scheduleVpUpdate`（二重 rAF + 毎フレーム `setVp` 再レンダリング）の呼び出しを排除し、`LogicFlow` と同様に `vpStateRef` から直接 `drawCanvasNow()` を描画して慣性終了／中断時のみ React state へ同期する方式へ統一しました。

## 2026-12-04 — v0.2-r0.0 スマートフォン・タブレット対応（タッチ操作・ドロワーUI）およびデスクトップサイドバー開閉・リサイズ描画の強化

### 実施内容

- **スマートフォン・タブレット向けフルタッチ操作コントローラ実装** (`src/components/SchematicCanvas.tsx`, `src/components/ComponentPalette.tsx`, `src/App.tsx`):
  - 1 本指パン移動（指数減衰慣性スクロール付き）、2 本指ピンチズーム＋同時パン（1 本指へのシームレス遷移・Safari ページピンチ抑止）に対応。
  - 端子・フローティング終端タップによる配線（始点タップ時の 5 グリッド先プレビュー付き）、配線タップ後の可視アンカーハンドル直接ドラッグ、素子／配線の長押し（300ms）による移動・経路調整またはコンテキストメニュー表示、空き領域長押し（500ms）による矩形範囲選択またはメニュー表示を実装。
  - 左パレットからの右方向スワイプ／長押し（260ms）ドラッグでドロワーを自動収納してキャンバスへ直接配置・既存素子上への配線維持差し替えに対応（通常タップ時はドロワーを開いたまま連続配置可能）。
- **3 軸レスポンシブ UI & 下部ステータスバー強化** (`src/App.tsx`, `src/styles.css`, `src/components/SchematicCanvas.tsx`):
  - `(max-width: 900px), (pointer: coarse), (max-height: 520px)` による `.touch-ui` 判定を導入し、スマートフォン・タブレットでは左右パレット／インスペクタを暗転バックドロップ付きのオーバーレイドロワー（初期閉・排他開閉）へ自動切替。
  - 横向きスマートフォン（`max-height: 520px`）向けにスリムヘッダ・コンパクト HUD を適用。
  - キャンバス下部ステータスバー（`.canvas-statusbar`）を LogicFlow と統一し、座標・配線モード・規格チップ、デバイス切替（タッチ UI では自動非表示）、ズーム／フィットボタン、`env(safe-area-inset-bottom)` 対応を整備。
- **デスクトップ向けサイドバー開閉時のゼロ伸縮 Canvas 描画・幅リサイズ強化** (`src/components/SchematicCanvas.tsx`, `src/App.tsx`, `src/styles.css`):
  - `<canvas>` を `position: absolute` で固定し、`ResizeObserver` 内でペイント前に同期的に `canvas.width/height` と `style.width/height` を一致させて再描画 (`drawCanvasNow`) することで、パレット／インスペクタ開閉・リサイズ時の 1 フレーム伸縮やちらつきを完全に解消。
  - サイドバー収納時のスライドアニメーション・リサイズ中のトランジション無効化 (`.is-resizing`)・中央配置 6px リサイズハンドル・ウィンドウ幅上限クランプ (`42%`)・ダブルクリック初期化・フローティング開閉ボタンのスライド表示を実装。

## 2026-12-03 — v0.1-r0.0 初期プロトタイプ構築（GUI 電気回路図エディタ & SVG/PNG/CircuiTikZ/Typst 出力）

### 実施内容

- **リポジトリ・ツールチェーン初期構築**:
  - Jujutsu (`jj`) + Git の colocated リポジトリを `LogicFlow-Analog/` ルートで初期化。
  - Vite+ (`vp`) + React 19 + TypeScript + Cloudflare Workers (`logicflow-analog`) 構成および OKF ドキュメント群を整備。
- **標準規格対応の統一ベクタ記号エンジン (`src/core/catalog.ts`, `src/core/symbols.ts`)**:
  - `IEC / JIS (現行)`・`IEEE / ANSI`・`旧JIS (慣用)` の 3 規格切替に対応した受動素子・電源・接地・半導体（ダイオード / BJT / MOSFET）・オペアンプ・計器・論理ゲート・制御ブロック線図・注釈を実装。
  - 下付き・上付き・ギリシャ文字・否定上線 (`~{...}`) を扱う数式ラベルエンジン (`src/core/mathLabel.ts`) を実装。
- **LogicFlow 統一操作感のインタラクティブ回路図エディタ**:
  - A* 障害物回避自動直交配線（角ばったシャープ 90° 配線）・自由配線・手動線分/頂点ドラッグ調整・フローティング終端延長・配線維持パーツ差し替え・90° 回転・左右/上下反転・紙面(白)/ダークテーマ切替・トラックパッド/マウス適応慣性パンズーム・Undo/Redo・`.lacirc.json` 保存/読込を実装。
- **出版品質エクスポータ (`src/core/exporters/`)**:
  - **SVG**（黒線描画、白背景 / 透過背景選択可）・高解像度 **PNG**・**LaTeX (`CircuiTikZ`)**・**Typst (`@preview/zap`)** 出力およびライブプレビューモーダルを実装。
- **サンプル回路 & ユニットテスト**:
  - 反転増幅回路・RC ローパスフィルタ・CMOS インバータ・フィードバック制御ブロック線図の 4 サンプルと、カタログ・数式ラベル・ルータ・エクスポータのユニットテストを追加。
