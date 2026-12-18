---
type: index
title: SchaltFlow Analog Knowledge Index
description: SchaltFlow Analog（旧 LogicFlow Analog）プロジェクトの設計・機能仕様・運用ルールを束ねる OKF ナレッジインデックス
tags: [index, okf, schaltflow, schaltflow-analog, logicflow-analog]
generated:
  by: agent/antigravity
  at: 2026-12-03T23:59:00+09:00
---

# SchaltFlow Analog Knowledge Index

この `docs/` ディレクトリは、**Open Knowledge Format (OKF)** に準拠した SchaltFlow Analog の Knowledge Bundle です。

---

## コンセプトドキュメント一覧

| ファイル                             | `type`          | 概要                                                                                |
| ------------------------------------ | --------------- | ----------------------------------------------------------------------------------- |
| [scope.md](./scope.md)               | `policy`        | 回路図エディタと段階的シミュレーション（Stage 2A〜2C）のスコープおよび非ゴール規定  |
| [architecture.md](./architecture.md) | `architecture`  | 技術選定、ディレクトリ構成、規格記号モデル、A* 直交ルータ、SVG/TeX/Typst 出力、配信 |
| [features.md](./features.md)         | `specification` | 操作体系、標準規格 (IEC/JIS, IEEE/ANSI, 旧JIS)、搭載素子、数式ラベル、出力仕様      |
| [simulation.md](./simulation.md)     | `specification` | 教育用リアルタイム MNA シミュレーション設計（Stage 2A〜2C）・UI 統合・ソルバ仕様    |
| [versioning.md](./versioning.md)     | `policy`        | 独自バージョニング `vx.y-rz.w`、SemVer/`package.json` 整合、Jujutsu (`jj`) 運用     |

---

## 人間専用ドキュメント（AI 編集禁止）

以下のファイルはプロジェクトオーナーが直接記述・管理する一次文書です。AI エージェントは参照のみ行い、明示的な指示なしに編集・フォーマットしないでください。

- [main.md](./main.md) — 初期要求・要件定義書

---

## 関連リソース

- [README.md](../README.md) — プロジェクト紹介・クイックスタート
- [CHANGELOG.md](../CHANGELOG.md) — バージョン別の変更履歴
- [AGENTS.md](../AGENTS.md) — AI エージェント向け開発ガイドライン
- [LICENSE](../LICENSE) — MIT License (Copyright (c) 2026 JJ1URG)
