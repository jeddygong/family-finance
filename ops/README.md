# 家庭版发布与恢复

| 操作 | GitHub | 已启用发布程序的服务器 |
| --- | --- | --- |
| 开 Pull Request | 运行 CI | 保持原版本 |
| 推送到 `main` | 发布虚构数据 Demo，独立运行 CI 和 Docker 演练 | 保持原版本 |
| 所有者手动发布 | 核对分支、提交、确认词和 CI | 每 3 分钟检查一次，验证请求后按提交构建 |

## 日常操作

1. 查看目标提交的 **Verify application and release**。通过后打开 **Actions → Request production release → Run workflow**，选择 `main`，输入 `DEPLOY` 并提交。仅支持个人公开仓库的所有者。
2. GitHub 绿色勾表示请求通过。服务器只处理最新的手动请求，拒绝旧提交、超过一小时的请求、重复运行和安装前的请求。失败后请重新发起 **Run workflow**。服务器不会执行 **Re-run jobs**。
3. 在服务器查看实际结果。`deployed` 表示应用校验通过且 Tunnel 容器已启动，`rolled-back` 表示原版本已经恢复。最后通过自己的域名检查登录及账本。域名、日志、数据库、SSH 私钥和 Tunnel 凭据均保留在服务器。

```bash
systemctl list-timers family-finance-release.timer
journalctl -u family-finance-release.service -n 60 --no-pager
cd /opt/family-finance
docker compose ps
docker compose images app
```

## 保护范围

- 服务器只读取 GitHub 公共 API，绑定仓库、所有者及工作流的数字 ID。通过 Git 精确拉取提交并用 `git archive` 构建，使用独立的限额 Buildx 构建器。CI 和服务器都不推送镜像。已安装的宿主机脚本独立维护，仓库推送不会自动替换它们。
- 构建成功后先用 SQLite 备份接口生成在线副本，包括已提交的 WAL 内容。新镜像在断网容器中用副本试跑 Drizzle 迁移，核对迁移文件、登录页、健康状态和匿名访问限制。此时生产仍可记账。
- 切换时使用与日备份共用的 `/run/family-finance-backup.lock`。只暂停本项目的 `cloudflared` 和 `app`，确认停止后再次备份最新数据。切换期间财务站点会短暂不可用。要求该 Tunnel 专属，数据库只有这一个应用写入。
- 校验 SQLite 完整性、外键、唯一家庭、有效管理员及所有原有表的记录和字段，包括软删除记录、持仓事件及会话。允许增加表和列、追加迁移历史。重写历史数据或删除字段的变更需另行评审。
- 每次切换在 `/var/lib/family-finance/releases/<运行编号>/` 保留独立的 `before.db`。原目录整体保留为 `original/`，新应用在副本上运行。通过校验后只替换 `.env` 的 `APP_IMAGE`，保留服务器 Compose、凭据、端口及其他设置。
- 恢复流量前发生故障会隔离失败副本、恢复原目录与原镜像，复核后再启动入口。进程意外退出时，下次检查根据 `pending.json` 继续恢复。已经允许恢复流量的版本只会重试启动入口，避免覆盖后来新增的账目。恢复校验失败时保持入口关闭并检查日志。
- 同机发布备份和旧镜像不自动清理。定期检查容量，保留经过恢复测试的加密异机副本。构建前可用空间不足 5 GiB 会拒绝发布。禁止清空数据目录或运行全局 Docker 清理。

## 首次安装服务器发布程序

适用于已初始化的 Linux amd64 单机，需 Python 3.10+、Git、systemd、Docker Compose v2+ 和 Buildx。使用默认目录与项目名 `family-finance`，应用以 UID 1000 运行，仅绑定回环地址。`data/` 只能存放 `family-finance.db` 及其 WAL/SHM 文件。请先确认有可恢复的备份。

在服务器上审阅正式提交后，从仓库根目录以 root 执行。已有专用构建器则跳过创建步骤。

```bash
docker buildx create --name finance-builder --driver docker-container \
  --driver-opt memory=1320m,memory-swap=1840m,cpu-period=100000,cpu-quota=100000
install -d -m 700 /opt/family-finance/ops
install -m 600 ops/{ledger.py,release.py,watch.py,probe.mjs} /opt/family-finance/ops/
install -m 644 ops/family-finance-release.{service,timer} /etc/systemd/system/
systemctl daemon-reload
cd /opt/family-finance
python3 -B ops/watch.py --arm OWNER/REPO
python3 -B ops/watch.py --check
systemctl enable --now family-finance-release.timer
```

将 `OWNER/REPO` 替换为自己的仓库。首次 `--arm` 会跳过全部历史请求，后续更新宿主机脚本保留 `watch.json`。只在 CI 已通过且 `--check` 成功后启用定时器。需要暂停后续发布时运行 `systemctl disable --now family-finance-release.timer`，等待正在执行的任务结束。

## 演练和恢复

在隔离的 Docker 测试环境执行以下命令。演练创建独立随机项目和虚构账本，故意让切换后的检查失败，再验证恢复和正常升级。

```bash
python3 -B -m unittest discover -s ops -v
git archive HEAD | docker build -t ff-ci:local -
sudo env TEST_IMAGE=ff-ci:local python3 -B ops/drill.py
```

若用户已在新版本记账，优先提交兼容现有数据库的修复，重新通过 CI 并手动发布。若需灾难恢复，先暂停定时器、关闭专用入口和写入服务，另存当前完整目录，在隔离环境对备份及对应镜像进行恢复和差异核对。确认后再人工切换。切勿直接用旧快照覆写线上文件或混用不同版本的 WAL。
