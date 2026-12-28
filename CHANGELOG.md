# 更新日志 · Changelog

[全部版本 · All releases](https://github.com/jeddygong/family-finance/releases)

## v1.0.0 — 2026-12-28

### 日账 · 家庭理财版首次稳定发布

- **共用账本**。创建一个家庭，邀请成员，按成员筛选收支。支持分类、快捷记账、撤销删除和月度报表。
- **理财持仓**。手动记录买入、市值和赎回，查看到期提醒。持仓变化与日常收支分开计算。
- **导入与备份**。支持 7 列及 8 列收支 CSV。可执行 SQLite 在线备份和完整性检查。
- **部署**。提供 Linux AMD64 与 ARM64 镜像、独立 Compose 文件、离线镜像和 SHA-256 校验值。
- **公开体验**。[在线 Demo](https://jeddygong.github.io/family-finance/) 使用虚构数据，刷新后重置。应用界面为简体中文。

首次部署请下载本页附件中的 `docker-compose.yml`，在空目录运行 `docker compose up -d --wait`，再打开 [localhost:3000](http://localhost:3000)。已有实例请先备份并核对原有数据挂载。详见[中文指南](https://github.com/jeddygong/family-finance/blob/v1.0.0/README.md)。

### First stable release

- Share a ledger, invite family members, filter transactions, undo deletions and review monthly reports.
- Track purchases, valuations and redemptions separately from day-to-day spending.
- Import and export transaction CSV files. Create and verify online SQLite backups.
- Run on Linux AMD64 or ARM64 using the prebuilt image, standalone Compose file or offline archive.
- Try the [browser demo](https://jeddygong.github.io/family-finance/) with fictional data. The interface is in Simplified Chinese.

For a new installation, download the attached `docker-compose.yml` into an empty directory, run `docker compose up -d --wait` and open [localhost:3000](http://localhost:3000). Back up existing installations and check volume mappings before upgrading. See the [English guide](https://github.com/jeddygong/family-finance/blob/v1.0.0/README.en.md).
