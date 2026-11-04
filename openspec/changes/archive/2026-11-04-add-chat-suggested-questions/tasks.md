## 1. Dify 工作流（工作流维护方）

- [x] 1.1 测试环境新增「推荐问题生成」LLM 节点（结构化输出 `suggested_questions: array[string]`、`error_strategy: fail-branch`）、「推荐问题生成兜底」代码节点，并接入「输出聚合节点」与 `fallback` 路由。
- [x] 1.2 修正「输出聚合节点」入参类型：`suggested_questions` 由 `object` 改为 `array[string]`，`fallback_suggested_questions` 为 `array[string]`。**2026-11-04 用户确认生产工作流已发布并完成功能验收，类型修正随发布生效；未再单独导出 DSL 复核。**
- [x] 1.3 将同一份工作流改动同步到生产环境，保持测试/生产节点、提示词、模型、schema、fail-branch 与输出字段一致。**2026-11-04 用户确认测试/生产功能一致并授权归档。**
- [x] 1.4 Dify 侧自测：`business_qa` / `query_link` / `lead_ack` / `fallback` 各一条，确认最终 `result.suggested_questions` 为 3 条字符串数组；临时制造建议节点失败，确认主回答正常且建议为空数组。**2026-11-04 用户按 `acceptance/manual-test-checklist.md` 完成四类路由与故障注入，确认无功能性问题。**

## 2. 后端：输出解析与平台归一化

- [x] 2.1 `backend/app/integrations/dify/output.py`：`NormalizedDifyOutput` 增加 `suggested_questions: list[str]`；`_normalize_from_mapping` 从最终输出解析，仅接受数组中的字符串并 strip，`to_public_dict()` 输出该字段。
- [x] 2.2 `backend/app/integrations/dify/streaming.py`：JSON 识别条件加入 `normalized_answer.suggested_questions`，确保结构化输出不会因 `followup_decision.reason` 为空而退回纯文本。
- [x] 2.3 `backend/app/modules/agent/output.py`：`NormalizedAgentOutput` 增加 `suggested_questions`，用 pydantic validator 统一做去空白、去重、最多 3 条、单条 60 字；`to_public_dict()` 包含该字段。
- [x] 2.4 `backend/app/modules/agent/handlers/qa_handler.py`：`_normalize_output` 映射 `suggested_questions`；`build_finish` 的 `output` 通过 `to_public_dict()` 自动带入。
- [x] 2.5 补 `test_dify_output.py` 与 `test_agent_handler_dispatch.py`：正常数组、缺失、非数组、混合类型、嵌套 JSON/code fence、去重/限 3/截 60、失败路径无建议。

## 3. 后端：会话消息持久化

- [x] 3.1 `backend/app/modules/conversation/models.py`：`ConversationMessage` 新增 `suggested_questions: Mapped[list[str]]` JSON 列，`nullable=False`、默认 `list`。
- [x] 3.2 新增 Alembic migration：可空加列 → `UPDATE` 回填 `JSON_ARRAY()` → 改 `NOT NULL`；确认 `alembic upgrade head` 与 `alembic check` 无漂移。
- [x] 3.3 `backend/app/modules/conversation/schemas.py`：`ConversationMessageCreate/Update/Read` 增加 `suggested_questions: list[str] = []`（Read 缺省空数组，旧数据可读）。
- [x] 3.4 `backend/app/modules/conversation/service.py`：`update_message` 对显式 `suggested_questions=None` 归一为 `[]`（与 `steps` 同规则），避免读接口校验 500。
- [x] 3.5 补 `test_conversation_service.py`：写入/读取、旧消息空数组、显式 None 归一、非字符串清理。

## 4. 后端：SSE 与调用记录

- [x] 4.1 `backend/app/api/v1/endpoints/chat.py`：成功路径在 `update_message` 后、`done` 前发送 `{"event":"suggested_questions","suggested_questions":[...]}`；仅非空发送；API Key 路径同样发送。
- [x] 4.2 成功路径将 `finish.output.get("suggested_questions")` 写入 assistant 消息；失败/中断路径不写建议（空数组）。
- [x] 4.3 补端到端测试：成功事件 + 落库；无建议不发事件；失败/中断不发；API Key 无会话但有事件；调用记录 `output` 含建议。

## 5. 前端：类型、渲染与交互

- [x] 5.1 `frontend/src/api/chat.ts`：`StreamEvent` 增加 `suggested_questions?: string[]`。
- [x] 5.2 `frontend/src/api/conversations.ts`：`ConversationMessage` 增加 `suggested_questions?: string[]`。
- [x] 5.3 `frontend/src/pages/chat/ChatPage.vue`：`Message` 增加 `suggestedQuestions`；`mapConversationMessage` 读取 `suggested_questions ?? []`。
- [x] 5.4 `ChatPage.vue` 流式回调：处理 `event.suggested_questions`（在 `done` 提前返回之前），写入当前 assistant 消息；收到新事件时覆盖为空/新数组。
- [x] 5.5 `ChatPage.vue` 模板：仅当前列表最后一条消息（该消息为 assistant、`COMPLETED`、非流式、打字机结束）展示建议按钮，最多 3 个；点击调用 `safeSend(question)`，不预填输入框；`loading` / `restoringConversation` / `!canChat` 时禁用；新一轮发送失败且空 assistant 被移除时旧按钮不得回归。
- [x] 5.6 `ChatPage.vue` `getStepMeta`：标题包含“推荐问题”的节点返回 `null`，隐藏“推荐问题生成/兜底”步骤。
- [x] 5.7 `ChatPage.vue` 样式：按钮置于 Markdown 正文之后、语音播报按钮之前；浅色背景、1px 边框、8px 圆角、hover 主色；375px 不溢出、不挤压输入区。
- [x] 5.8 补 `ChatPage.test.ts`：展示/点击发送、仅最新一条、流式中/失败/空建议不展示、历史恢复展示、新一轮后旧按钮消失、步骤隐藏。
- [x] 5.9 `cd frontend && npm test` 与 `npm run build` 通过。

## 6. 文档同步

- [x] 6.1 `docs/api.md`：SSE 事件表新增 `suggested_questions`；说明空数组不发、API Key 路径同样收到、建议不进入 `text`。
- [x] 6.2 `Archi.md`：§5.2 问答流程补充建议字段、SSE 事件与持久化；§6 数据模型 `conversation_message` 增加 `suggested_questions`。（阿基 2026-11-04 同步）
- [x] 6.3 `docs/frontend-design.md`：§3.2 增加建议问题按钮的展示位置、仅最新一条、点击行为、失败/无建议不占位、移动端布局。
- [x] 6.4 `CHANGELOG.md` 写入变更摘要与质量门结果（阿基 2026-11-04 完成）。

## 7. 质量门与人工验收

- [x] 7.1 `cd backend && uv run pytest` 全绿；`uv run ruff check` 无错；`alembic upgrade head` + `alembic check` 无漂移。
- [x] 7.2 `cd frontend && npm test`、`npm run build` 通过。
- [x] 7.3 人工验收：`business_qa` / `query_link` / `lead_ack` / `fallback` 四类回答各验证建议展示与点击；建议节点故障注入验证主回答不受影响；1366×768 与 375×812 视口检查按钮不溢出。（老K完成 `business_qa` + `fallback`；2026-11-04 用户按 `acceptance/manual-test-checklist.md` 补验 `query_link` / `lead_ack` / 故障注入及视口，确认无功能性问题）

## 8. 归档（阿基）

- [x] 8.1 更新 `Archi.md` / `CHANGELOG.md` 事实，同步 `DECISIONS.md` ADR-024 落地状态。（阿基 2026-11-04 完成）
- [x] 8.2 归档 change，delta 合并入 `openspec/specs/agent-handler-dispatch/` 与 `openspec/specs/chat-experience/`。（阿基 2026-11-04 完成，归档路径 `openspec/changes/archive/2026-11-04-add-chat-suggested-questions/`）
- [x] 8.3 关闭 `PLAN.md` P13。（阿基 2026-11-04 完成）

## 9. 实施记录（老K，供阿基评审与归档引用）

改动范围：

- 后端：`integrations/dify/{output,streaming}.py`、`modules/agent/output.py`、`modules/agent/handlers/qa_handler.py`、`modules/conversation/{models,schemas,service}.py`、`api/v1/endpoints/chat.py`、新 migration `20261103_1040_8d3c1f6a92b4_add_conversation_message_suggested_questions.py`；测试 `test_dify_output.py`、`test_agent_handler_dispatch.py`、`test_conversation_service.py`。
- 前端：`api/chat.ts`、`api/conversations.ts`、`pages/chat/ChatPage.vue`、`pages/chat/ChatPage.test.ts`。
- 文档：`docs/api.md`、`docs/frontend-design.md`（`Archi.md` / `CHANGELOG.md` 按约定留给阿基）。

质量门结果（本机 Windows，2026-11-03）：

- `cd backend && .venv\Scripts\python.exe -m pytest app/tests -q`：**306 passed**（512s，MySQL 8.4；改动前基线 285）。
- `cd backend && ruff check`：`All checks passed!`。
- `cd backend && alembic upgrade head` + `alembic check`：`No new upgrade operations detected`。
- `cd frontend && npx vue-tsc --noEmit`：通过。
- `cd frontend && npm test`：**46 passed**（ChatPage 45，改动前 39）。
- `cd frontend && npm run build`：成功（仅既有 chunk 体积告警）。

人工验收（7.3，真实 Dify 链路，已执行项）：记录见 `acceptance/report.md`、截图 `acceptance/01..06-*.png`、可复跑脚本 `acceptance/accept.mjs`，已执行项全部通过：

1. `business_qa` 回答下方展示 3 条真实建议（如“金华仓库能提供哪些加工服务？”），位置在正文之后、语音播报之前，`aria-label` 为“推荐追问”。
2. 工作流步骤展开后不含「推荐问题生成/兜底」节点。
3. 点击建议直接发送该问题（请求体可见），新一轮流式期间旧按钮立即消失，新回答完成后展示它自己的 3 条建议。
4. 刷新已打开会话后，历史消息恢复出建议按钮。
5. `fallback` 路由的静态建议同样展示（3 条）。
6. 375×812 下按钮占满气泡宽度、页面无横向溢出。

验收数据：验收前记录基线（conversation 15 / message 40 / invocation 20 / sales_lead 3 / lead_capture_event 4 / lead_contact 1），验收后按时间窗口清理新建的 2 条会话、6 条消息、3 条调用记录、1 条线索与 2 条采集事件，库已回到基线。

未覆盖/受限项：

- `query_link`、`lead_ack` 两类路由未单独跑真实验收（同属一次问答链路，前端展示逻辑与 `business_qa` 无分支差异）。
- 「建议节点故障注入」未执行：需要临时改 Dify 工作流；平台侧“无建议/失败路径”由单测与端点测试覆盖（空数组不发事件、失败不写建议）。
- 生产 Dify 工作流的类型元数据与发布复核仍待 1.2–1.4。

与 design 的实现偏差（附理由）：

1. **展示条件以“列表最后一条消息”为准**（`msg.id === messages[messages.length - 1].id` 且该消息 assistant + `COMPLETED` + 非流式 + 打字机结束 + 建议非空），而不是“最后一条 COMPLETED assistant 消息”。原因：新回答流式时还不是 COMPLETED，按“最后一条 COMPLETED”判定会让旧按钮滞留；新一轮发送失败、空 assistant 被移除后列表末尾回到 user 消息，旧按钮也不得回归。**该口径已按 R-035 同步到 spec delta、design D5、tasks 5.5 与 `docs/frontend-design.md` §3.2。**
2. **SSE 端到端测试沿用项目既有 endpoint 直调模式**（`patch AgentRuntimeService.stream_chat` + 消费 `response.body_iterator`），未引入 FastAPI `TestClient`。原因：`test_conversation_service.py` 已有同类 endpoint 断言，覆盖事件顺序、落库、API Key、失败路径；新增 TestClient 会形成第二套并存基建。若评审要求 socket 级 HTTP 再补。
3. **失败/中断路径不显式写 `suggested_questions=[]`**：消息创建默认即空数组，成功路径才写建议，故无需额外 update；测试断言其保持 `[]`。
4. **前端不做二次截断**：平台侧已保证 ≤3 条、≤60 字；`mapConversationMessage` 只做 `?? []` 兜底，避免两处规则漂移。

## 10. 复审修复记录（R-033 / R-034 / R-035，老K）

| 编号 | 修复内容 | 落点 |
|---|---|---|
| R-033 | 验收材料去凭据、去绝对路径：`ACCEPT_PHONE` / `ACCEPT_PASSWORD` 去掉明文默认值，缺失时以退出码 2 退出；报告 `screenshots` 只记文件名；`report.json` 的 6 条截图为文件名 | `acceptance/accept.mjs`、`acceptance/report.json` |
| R-034 | `shouldShowSuggestedQuestions` 判定改为“列表最后一条消息 + assistant + `COMPLETED` + 非流式 + 打字机结束 + 建议非空”，删除冗余的 `latestAssistantMessageId`；补“新一轮发送失败、空 assistant 被移除后旧按钮不回归”用例 | `ChatPage.vue`、`ChatPage.test.ts` |
| R-035 | 规格/设计/任务/前端规范统一为“列表最后一条消息”口径；spec 新增“新一轮发送失败”场景 | `specs/chat-experience/spec.md`、`design.md` D5、`tasks.md` 5.5、`docs/frontend-design.md` §3.2 |

复验（本机，2026-11-03 复审修复后）：

- `cd frontend && npx vue-tsc --noEmit`：通过。
- `cd frontend && npm test`：**47 passed**（ChatPage 46，新增 1 条 R-034 用例）。
- `cd frontend && npm run build`：成功。
- `openspec validate --all --strict`：6 passed / 0 failed。
- 后端本轮零改动，沿用上一轮 306 passed / `ruff` 通过 / `alembic check` 无漂移。
- `acceptance/` 已按 REVIEW R-033 的模式清单（MySQL 口令、演示账号口令、手机号、本机绝对路径、明文凭据字段）扫描并零命中；`node --check accept.mjs` 通过。为避免把扫描串本身写进入库目录，此处不再重复列出字面量。

## 11. 归档记录（阿基）

- 2026-11-04 用户按 `acceptance/manual-test-checklist.md` 完成人工验收，确认无功能性问题并授权归档；R-036 关闭。
- Dify 1.2 / 1.3 未再单独导出 DSL 复核类型，按用户生产验收接受，已在任务注中记录。
- `Archi.md`、`CHANGELOG.md`、`DECISIONS.md` ADR-024、`PLAN.md` P13、`REVIEW.md` R-036 已同步。
- 8.2 在 `openspec archive` 成功后勾选。
