# R-036 人工验收测试清单（推荐追问）

> 目标：用最少用例覆盖全部规格场景、4 条 Dify 路由、6 个前端展示条件、2 类失败路径。
> 使用方式：按「前置 → P0 → P1 → Dify → 清理」顺序执行；通过后勾选 `tasks.md` 7.3，并把证据补进 `report.md`。

## 0. 判定口径

- **P0 必须全过**；P1 失败要记录影响，由阿基判定是否阻断归档。
- 每条用例必须有证据：截图 + 关键 JSON/Network/DB 结果，不能只写“看起来正常”。
- 证据命名：`07-query-link.png`、`08-lead-ack.png`、`09-failure-injection.png`、`10-375-query-link.png`。
- 环境：前端 `http://127.0.0.1:3410`、后端 `127.0.0.1:8240`、Dify 测试应用（生产只做只读 DSL 核对，不注入故障）。

## 1. 前置检查（约 5 分钟）

- [ ] `git status` 干净或只含本 change；记录当前 commit/工作区状态。
- [ ] 后端健康：`GET /health` 返回 200；前端可登录。
- [ ] Dify 测试应用可运行；生产应用已发布包含类型修正的版本。
- [ ] 记录数据库基线（上次为 conversation 15 / message 40 / invocation 20 / sales_lead 3 / lead_capture_event 4 / lead_contact 1，仅作参考）。
- [ ] 浏览器准备 1366×768 与 375×812 两个视口；打开 DevTools Network（保留日志）与 Console。
- [ ] 准备一个**未使用过的虚构手机号**用于 lead_ack，记录在验收备注中；不要使用真实客户号码。

## 2. 路由测试数据

| 路由 | 输入问题 | 预期路由依据 | 预期建议来源 |
|---|---|---|---|
| business_qa | `金华仓库能提供哪些加工服务？` | 业务能力咨询 | LLM 生成 3 条 |
| query_link | `帮我查一下库存` | 自助查询库存 | LLM 生成 3 条，至少 1 条指向其他自助类目 |
| lead_ack | `我手机号是 <你的虚构测试号码>`（执行时替换） | 仅补充线索、无新业务疑问 | LLM 生成 3 条，围绕公开业务范围 |
| fallback | `今天天气怎么样？` | 与业务无关 | 「输出调整节点」静态 3 条 |

> LLM 路由可能抖动。若首轮未命中目标路由，先用 Dify 运行日志确认 `answer_route`，再用更精确的措辞重试；不要用“重试到出现建议”代替路由验证。

## 3. P0：四路由主路径（约 20 分钟）

每个路由都执行同一组检查，避免四套重复脚本：

| # | 检查项 | business_qa | query_link | lead_ack | fallback |
|---|---|---|---|---|---|
| 1 | 新会话发送后回答正常完成，无错误条 | ☐ | ☐ | ☐ | ☐ |
| 2 | 回答下方出现 **3 个**建议按钮，文本非空、≤60 字 | ☐ | ☐ | ☐ | ☐ |
| 3 | 展开步骤，不含「推荐问题生成」「推荐问题生成兜底」 | ☐ | ☐ | ☐ | ☐ |
| 4 | 点击第 1 条建议，Network 请求体 `question` 与按钮文本完全一致 | ☐ | ☐ | ☐ | ☐ |
| 5 | 点击后输入框未被预填；旧按钮在流式期间立即消失 | ☐ | ☐ | ☐ | ☐ |
| 6 | 新一轮回答完成后，展示它自己的 3 条建议 | ☐ | ☐ | ☐ | ☐ |

路由专项（每条都在 Dify 运行日志记录 `answer_route`，避免“建议出现但路由不对”误判通过）：

- [ ] **R1 business_qa**：`answer_route=business_qa`；建议与回答内容直接相关，不出现“推荐问题生成”步骤；截图 `01` 可复用为基线。
- [ ] **R2 query_link**：`answer_route=query_link`；回答包含自助查询入口/链接，且入口可点击/`href` 正确；建议中至少 1 条指向其他自助查询类目；截图 `07-query-link.png`。
- [ ] **R3 lead_ack**：`answer_route=lead_ack`；回答确认已记录联系方式；检查 `sales_lead` / `lead_capture_event` / `lead_contact` 新增记录与基线差异；截图 `08-lead-ack.png`。
- [ ] **R4 fallback**：`answer_route=fallback`；3 条建议来自「输出调整节点」静态配置，不是 LLM 生成；截图 `05` 可复用。

## 4. P1：前端状态矩阵（约 15 分钟）

### P1-1 流式中不展示

- [ ] 在 business_qa 会话中发送一个长回答；流式期间（发送后 1 秒内）断言建议按钮数为 **0**。
- [ ] 可用 DevTools “Slow 4G” 放大观察窗口；不要只看最终截图。

### P1-2 打字机结束才展示

- [ ] 回答 `done` 后观察：文字仍在逐字输出时按钮不出现；文字停止、`displayContent === content` 后按钮才出现。
- [ ] 记录“按钮出现时文字已完整”的截图或录屏。

### P1-3 发送失败且空 assistant 被移除（R-034 回归，必测）

- [ ] 先让历史会话展示建议（1 个即可）。
- [ ] 临时停止后端，或 DevTools 阻断 `/api/v1/chat/*`，再发送新问题。
- [ ] 断言：错误条出现；空 assistant 被移除；**上一条回答的建议按钮为 0**。
- [ ] 恢复后端，确认可继续发送。

### P1-4 流式中途失败（可选，P2）

- [ ] 流式输出部分内容后断网/停止后端。
- [ ] 断言：已生成内容保留；消息为失败态；建议按钮为 0；不出现旧建议。

### P1-5 历史恢复

- [ ] 刷新当前会话；断言建议按钮从消息数据恢复，数量/文本与刷新前一致。
- [ ] 展开步骤，仍不含“推荐问题生成/兜底”。
- [ ] 打开一个**旧会话**（无 `suggested_questions` 字段），不报错、不显示按钮占位。

### P1-6 切换会话与“仅最新一条”

- [ ] 打开历史会话 A（有建议），再切到会话 B（有建议）；A 的建议不应出现在 B。
- [ ] 在会话 B 中发送新问题，流式期间旧建议立即消失。
- [ ] 切回 A，A 的最后一条回答建议正常恢复。

### P1-7 窄屏 375×812

- [ ] 在 query_link 或 business_qa 的有建议回答上切到 375×812。
- [ ] 断言：按钮占满气泡可用宽度、不横向溢出、不遮挡输入区/播报按钮；截图 `10-375-query-link.png`。
- [ ] 1366×768 再确认一次无溢出（截图 `01` 可复用）。

### P1-8 无建议/空数组

- [ ] 通过 Dify 故障注入让建议节点返回空数组（见 F1）。
- [ ] 断言：回答正常；建议按钮 **0 个**；不占位、不改变气泡高度；无错误条。
- [ ] EventStream 中正常回答的 `suggested_questions` 事件在 `done` 之前；空数组/失败时没有该事件。

## 5. P0：Dify 故障注入（约 10 分钟）

在 **Dify 测试应用副本**中执行，禁止在生产应用注入。

- [ ] 将「推荐问题生成」节点临时改为不可用模型/无效凭据，或临时改坏节点代码，确认触发 `fail-branch` 到「推荐问题生成兜底」。
- [ ] 运行 `business_qa` 一条；断言：主回答正常、`suggested_questions=[]`、无 `suggested_questions` SSE、UI 无按钮、无错误条。
- [ ] 查 `conversation_message.suggested_questions` 为 `[]`，`agent_invocation_record.status=SUCCEEDED`。
- [ ] 恢复节点配置并重新验证一条正常回答；截图 `09-failure-injection.png`。

## 6. Dify 1.2–1.4 生产同步

### 6.1 生产类型与发布

- [ ] 在 Dify 生产应用 UI 确认：`suggested_questions` 为 `Array[String]`，`fallback_suggested_questions` 为 `Array[String]`。
- [ ] 导出生产 DSL（发布时间之后导出），核对：
  - [ ] `suggested_questions` 类型为 `array[string]`（或等价的字符串数组类型）。
  - [ ] `fallback_suggested_questions` 类型为 `array[string]`。
  - [ ] 存在 `推荐问题生成 [fail-branch] -> 推荐问题生成兜底` 边。
  - [ ] 「输出聚合节点」同时接收 `suggested_questions` 与 `fallback_suggested_questions`。
  - [ ] 工作流节点/边数量与测试环境一致（当前 22 节点 / 25 边，若变更需说明）。
- [ ] 记录发布时间、导出时间、导出文件名。

### 6.2 四路由 Dify 自测

- [ ] 在 Dify 测试应用运行四类问题，查看最终 `result.suggested_questions`：均为 3 条字符串数组。
- [ ] 生产只做安全 smoke：`business_qa` + `fallback`；`lead_ack` 会产生真实线索，需业务确认或改用测试应用验证。
- [ ] 若生产必须跑 `query_link`/`lead_ack`，先确认线索清理责任人与窗口。

## 7. 自动化质量门

| 命令 | 期望 |
|---|---|
| `cd backend && uv run pytest` | 306 passed（本地测试目录，仓库约定不入库） |
| `cd backend && uv run ruff check` | All checks passed |
| `cd backend && uv run alembic current && uv run alembic check` | head / 无漂移 |
| `cd frontend && npm test` | 47 passed（ChatPage 46） |
| `cd frontend && npm run build` | 成功（含 `vue-tsc`） |
| `openspec validate --all --strict` | 6 passed / 0 failed |
| `node --check acceptance/accept.mjs` | 通过 |
| `git diff --check` | 干净 |

## 8. 追溯矩阵（证明“全面”）

| 规格场景 | 对应用例 | 证据 |
|---|---|---|
| 正常展示与点击 | P0 四路由（1–6） | 截图 + Network 请求体 |
| 无建议 | P1-8、F1 | 截图 + DB `[]` |
| 流式中或失败 | P1-1、P1-3、P1-4 | 截图/录屏 + 错误条 |
| 仅最新一条 | P0 点击后新回答、P1-6 | 截图 |
| 新一轮发送失败 | P1-3 | 截图 + 按钮数 0 |
| 历史会话恢复 | P1-5 | 刷新前后截图 |
| 内部步骤隐藏 | P0 四路由（3） | 步骤展开截图 |
| 窄屏布局 | P1-7 | 375 截图 + `scrollWidth` |

**覆盖论证：**

- 规格场景 **8/8** 有对应用例；
- Dify 路由 **4/4**（business_qa / query_link / lead_ack / fallback）；
- 前端展示条件 **6/6**：角色、最后一条、`COMPLETED`、非流式、打字机结束、建议非空，分别由 P1-6、P1-3、P1-3/4、P1-1、P1-2、P1-8 覆盖；
- 后端路径 **3/3**：成功有建议（P0）、成功空数组（F1）、失败（P1-3）；API Key 路径由自动化测试覆盖；
- 视口 **2/2**、持久化 **2/2**（新消息 + 旧历史）、失败类型 **2/2**（Dify 节点故障 + 平台/网络失败）。

## 9. 清理与收尾

- [ ] 按时间窗口清理本轮新建的 conversation / message / invocation / sales_lead / lead_contact / lead_capture_event，确认回到基线。
- [ ] 把四路由结果、故障注入结果、截图编号补进 `acceptance/report.md` 与 `report.json`。
- [ ] 更新 `tasks.md` 7.3 勾选；在 `REVIEW.md` R-036 写关闭记录。
- [ ] 确认 `acceptance/` 无明文账号、无本机绝对路径、无真实客户手机号。
- [ ] 执行第 7 节自动化门，全部通过后再归档。

## 10. 时间预算

| 阶段 | 时间 |
|---|---|
| 前置 | 5 min |
| P0 四路由 | 20 min |
| P1 状态矩阵 | 15 min |
| Dify 故障注入 | 10 min |
| Dify 生产核对 | 10 min |
| 清理/证据 | 5 min |
| **合计** | **约 65 min** |

> 若时间只够跑核心：先做 P0 四路由 + P1-3 + F1（约 35 分钟），其余补跑；不能只跑 business_qa 就宣称四路由覆盖。
