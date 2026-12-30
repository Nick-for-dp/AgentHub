# CRM 线索推送上线与运维

一条线索最多在 CRM 创建一条流程；首版只创建，不更新。

以下命令均由 `agenthub` 在 `/opt/agenthub/backend` 执行：

```bash
sudo -u agenthub bash -lc "cd /opt/agenthub/backend && uv run python -m app.modules.crm_push.cli <命令>"
```

## 1. 运行模型

- `CRM_PUSH_ENABLED` 是唯一总开关：配置完整后设为 `true`，之后一直保持；只有线上异常需要止损时才改回 `false`。
- 首次历史补推用人工命令 `backfill`。每次最多处理 `CRM_BATCH_LIMIT`（默认 50）条，可用 `--limit` 调整。
- 每日任务只执行 `daily`。`backfill` 在不再有正在发送或到期的历史任务后自动把“历史已补完”写入数据库；`daily` 看不到标记就拒绝执行，因此提前启用 timer 也不会推历史。
- 两个入口共用 `lead_crm_push` 台账和发送服务，不要另写一套脚本复制发送逻辑。
- 标记只表示没有正在发送或到期的历史待发任务；`REJECTED`、`FAILED`、`UNCERTAIN` 仍留在台账由人工处理，不会阻塞后续日常任务。

## 2. 生产配置

编辑 `/opt/agenthub/backend/.env`（权限 `600`，owner `agenthub`）：

```dotenv
ENVIRONMENT=production
CRM_PUSH_ENABLED=true
CRM_BASE_URL=http://10.128.140.201:8080
CRM_CLIENT_ID=<CRM 客户端 ID>
CRM_CLIENT_SECRET=<CRM 客户端密钥>
CRM_USER_ID=<生产环境 userId>
CRM_DEPARTMENT_ID=<生产环境 departmentId>
```

其他 `CRM_*` 参数有默认值，见 [backend/.env.example](../backend/.env.example)，通常不用改。租约必须至少是请求预算的 3 倍。

- 测试地址、测试 userId/departmentId 不能用于生产；值见《CRM 线索库 OpenAPI 发起流程接口文档》。
- 生产当前走 CRM 内网直连 `http://10.128.140.201:8080`；WAF 恢复后可将 `CRM_BASE_URL` 切回 `https://crm.zjmi56.com`。本地/测试环境只能使用 `https://crmtest.zjmi56.com`。
- CLI 每次启动都会读取 `.env`；设为 `true` 或临时关闭不需要重启后端。
- 秘密只写在 `.env` 中，不进仓库、命令参数或日志。

## 3. 首次上线与历史补推

### 3.1 部署代码和迁移

```bash
sudo -u agenthub /opt/agenthub/deploy/backup/mysql_backup.sh
sudo -u agenthub git -C /opt/agenthub/repo fetch origin --prune
sudo -u agenthub git -C /opt/agenthub/repo merge --ff-only origin/main
sudo -u agenthub bash -lc "cd /opt/agenthub/backend && uv sync"
sudo -u agenthub bash -lc "cd /opt/agenthub/backend && uv run alembic upgrade head"
sudo -u agenthub bash -lc "cd /opt/agenthub/backend && uv run alembic check"
sudo systemctl restart agenthub-backend
curl -fsS http://127.0.0.1:8240/health
```

迁移 head 为 `b4e2a7c9d1f3`，新增 `lead_crm_push` 和 `crm_push_state`。本次没有前端改动，不需要构建前端。

### 3.2 只读核对

```bash
uv run python -m app.modules.crm_push.cli dry-run
uv run python -m app.modules.crm_push.cli status
```

`dry-run` 不调用 CRM，也不需要 Token。记录总线索数、当前符合条件数、尚未建账数、跳过原因；首次上线时 `status` 应全部为 0。若已有记录，先查清来源再继续。

### 3.3 人工补历史

先推 1 条让 CRM 核对：

```bash
uv run python -m app.modules.crm_push.cli backfill --limit 1
```

退出码为 0 且 CRM 确认这条流程正常后继续：

```bash
uv run python -m app.modules.crm_push.cli backfill --limit 10
```

重复执行，或在积压不大时直接执行 `backfill`，直到输出：

```text
历史补推标记: 已写入
```

标记写入只说明没有正在发送或到期的历史待发任务。此时用 `dry-run` 和 `status` 核对：若仍有等待次日重试的 `PENDING` 或异常记录，按第 5 节处理；需要提前重试时先核对原因再使用 `retry`。

每次出现 `REJECTED`、`FAILED`、`UNCERTAIN` 或退出码 4，先按第 5 节处理，不要盲目继续下一批。

### 3.4 启用每日任务

历史补推完成并核对异常后，安装一次 timer 并启用：

```bash
sudo cp /opt/agenthub/repo/deploy/systemd/agenthub-crm-push.service /etc/systemd/system/
sudo cp /opt/agenthub/repo/deploy/systemd/agenthub-crm-push.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now agenthub-crm-push.timer
systemctl list-timers --all | grep agenthub-crm-push
```

每日任务为北京时间 03:40。`daily` 在没有补推完成标记时拒绝执行；提前启用 timer 也不会推历史。如果今天只做历史补推，可以不启用 timer；`CRM_PUSH_ENABLED` 保持 `true` 不会自动发送。

## 4. 测试环境

本地/测试库使用 CRM 测试地址、测试 userId 和 departmentId。若本地测试库此前手工推过下面两条，先登记，避免 `backfill` 重复创建（仅对应测试库执行，生产不执行）：

```bash
uv run python -m app.modules.crm_push.cli record-existing \
  01a0c1ed-4eb5-771b-94dc-7524c5a3c748 \
  --workflow-instance-id d677517b4827419e83234236369bfa17 \
  --work-item-id 643d598bcf7d4ad5b7aa9bb64a6f4478 \
  --submitted-at 2026-12-30T10:15:13+08:00

uv run python -m app.modules.crm_push.cli record-existing \
  01a1a437-a7dc-71e2-a8e1-05a1584676ff \
  --workflow-instance-id 311f3dc160394eb388b333ac4f81aa12 \
  --work-item-id bd140c9cc15e41deb1515104b7a8a108 \
  --submitted-at 2026-12-30T10:15:13+08:00
```

然后 `dry-run`，再用 `backfill --limit 1` 向 CRM 测试环境真实推一条。测试数据允许再新增一条测试流程；生产上线前要先在测试环境确认 Token、请求和回写正常。

## 5. 异常处理

| 退出码 | 含义 | 处理 |
|---|---|---|
| 0 | 本轮无异常 | 继续或结束 |
| 2 | 配置错误、总开关关闭或 `daily` 没有补推标记 | 修正配置或先完成 `backfill` |
| 3 | Token/CRM 调用失败 | 停止，检查网络和凭据 |
| 4 | 本轮出现 `REJECTED`、`FAILED`、`UNCERTAIN` 或迟到结果 | 停止，先看 `status --state ...` |

常用命令：

```bash
# 查看异常明细
uv run python -m app.modules.crm_push.cli status --state UNCERTAIN

# CRM 已确认流程存在：补记流程 ID
uv run python -m app.modules.crm_push.cli record-existing <lead_id> \
  --workflow-instance-id <workflowInstanceId> --work-item-id <workItemId> \
  --note "CRM 核对发现已创建"

# CRM 已确认没有创建；隔离期结束后重新排队
uv run python -m app.modules.crm_push.cli resolve <lead_id> \
  --not-created --note "CRM 确认未创建"

# 修正数据后重试明确拒绝或失败耗尽的记录
uv run python -m app.modules.crm_push.cli retry <lead_id> --note "修正后重试"
```

- `UNCERTAIN` 不能直接重试，必须核对 CRM；确认未创建后也须等隔离期结束。
- `SENDING` 期间不能 `record-existing`，等发送结果或租约恢复。
- 人工处理建议加 `--operator <真实姓名>`；不加时优先记录 `SUDO_USER`。
- 不要直接改数据库。

## 6. 停用、回滚与风险

紧急停止只需关闭 timer，并把 `CRM_PUSH_ENABLED` 改为 `false`：

```bash
sudo systemctl disable --now agenthub-crm-push.timer
```

不要删除 `lead_crm_push`、`crm_push_state`，不要做 Alembic downgrade。代码回滚后保留两张表，否则重跑会失去防重依据。已经推送成功后不要恢复旧数据库备份；如必须恢复，先核对并补记 CRM 已创建的流程。

自动重试依赖 CRM 确认 401/403、429、4xx、业务非零 `errcode` 和连接失败都发生在创建流程之前；若无法确认，应先调整分类再上线。慢速分块响应或进程长时间暂停超过租约与隔离期，仍是无幂等接口下的剩余风险。
