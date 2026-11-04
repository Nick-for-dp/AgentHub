## Why

营销部要求在 AI 回答下方展示“用户可能想问的问题”（最多 3 条），点击后直接继续提问，参考竞品“相关问题”交互。

Dify 测试工作流已完成配套改动：新增「推荐问题生成」LLM 节点，在最终 JSON 输出中提供 `suggested_questions`；节点失败走 `fail-branch` 到代码节点并降级为空数组，`fallback` 路由由「输出调整节点」提供静态建议。平台目前不解析、不持久化、不下发该字段，前端也没有展示位，因此需要补齐平台侧消费链路。

决策见 `DECISIONS.md` ADR-024；计划项 `PLAN.md` P13。

## What Changes

- **Dify 输出归一化**：`integrations/dify/output.py` 解析 `suggested_questions`；`streaming.py` 的 JSON 识别条件纳入该字段，避免结构化输出被当成纯文本。
- **平台输出契约**：`NormalizedAgentOutput` 增加 `suggested_questions`，统一做去空白、去重、最多 3 条、单条最多 60 字；缺失/非法按空数组处理，不影响 `text` / `lead_deltas` / `followup_decision`。
- **持久化**：`conversation_message` 新增 `suggested_questions` JSON 列（Alembic migration + 存量回填），成功路径写入，历史消息接口返回。
- **SSE**：成功流在 assistant 消息持久化之后、`done` 之前发送 `{"event":"suggested_questions","suggested_questions":[...]}`；空数组不发事件；API Key 路径同样兼容。
- **前端**：只在最新一条完整完成的 assistant 消息下方展示按钮组；流式中、失败/中断、无建议不展示；点击复用现有 `safeSend` 发送链路，不预填输入框；历史恢复后最后一条回答仍展示；隐藏 Dify「推荐问题生成/兜底」步骤。
- **文档与工作流同步**：`docs/api.md` SSE 事件表、`Archi.md` 流程与数据模型、`docs/frontend-design.md` 消息区规范；生产环境 Dify 工作流同步同一改动，并修正 `输出聚合节点` 中 `suggested_questions` 变量类型为 `array[string]`。

## Capabilities

### New Capabilities

- 无。

### Modified Capabilities

- `agent-handler-dispatch`: 新增“问答输出携带推荐追问”的运行契约——归一化、SSE 事件、产品会话持久化、调用记录输出与 API Key 兼容。
- `chat-experience`: 新增“回答下方展示推荐追问”的 UI 要求——仅最新一条、点击发送、历史恢复、无建议不占位、内部步骤隐藏。

## Impact

- 后端：`app/integrations/dify/output.py`、`streaming.py`；`app/modules/agent/output.py`、`handlers/qa_handler.py`；`app/modules/conversation/{models,schemas,service}.py`；`app/api/v1/endpoints/chat.py`；新增 Alembic migration；对应单测与端到端测试。
- 前端：`src/api/chat.ts`、`src/api/conversations.ts`、`src/pages/chat/ChatPage.vue`、`ChatPage.test.ts`。
- 文档：`docs/api.md`、`Archi.md`、`docs/frontend-design.md`、`CHANGELOG.md`；`DECISIONS.md` 已立 ADR-024。
- 数据库：`conversation_message` 新增一列；无新表、无调用记录结构变更（建议通过 `output` 与 `snapshot.runtime.dify_final_output` 可审计）。
- 外部契约：`POST /api/v1/chat/{agent_code}` 的 SSE 新增可选事件，属向后兼容增量；旧前端/旧消费方忽略未知事件即可。
- Dify：测试环境已就绪；生产环境需要同步同一工作流，否则生产不会产生建议（功能降级为无按钮，不影响回答）。

## Non-goals

- 不做平台侧二次 LLM 生成，也不调用 Dify 自带的“下一轮建议问题”API。
- 不新增独立建议表、点击埋点、采纳率统计或管理端配置界面；如后续需要另立 change。
- 不做平台侧静态兜底配置：`fallback` 路由的静态建议由 Dify「输出调整节点」提供；业务路由生成失败时按无建议处理。
- 不改变 lead followup 语义，不把建议拼入 `text`、不参与 Markdown 渲染或 TTS。
- 不改变既有 `answer` / `thought` / `node` / `conversation_id` / `done` / `error` 事件语义。
