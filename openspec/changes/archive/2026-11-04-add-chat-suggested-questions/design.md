## Context

Dify 测试工作流已完成配套改动：

- 新增「推荐问题生成」LLM 节点（`qwen3.8-flash`、temperature 0.3、结构化输出 `suggested_questions: array[string]`、`error_strategy: fail-branch`），位于「收尾编排」之后；
- 失败分支进入「推荐问题生成兜底」代码节点，返回 `{"suggested_questions": []}`；
- 「输出聚合节点」新增 `suggested_questions` 与 `fallback_suggested_questions` 两个入参，在最终 `result` 中输出 `suggested_questions`；
- `fallback` 路由的「输出调整节点」直接提供 3 条静态建议。

平台现有链路：Dify 最终输出（`text` / `lead_deltas` / `followup_decision`）由 `integrations/dify/output.py` 归一化，`streaming.py` 在识别到结构化 JSON 时把 `answer` 替换为纯文本并保留归一化结果，`qa_handler` 转为平台 `NormalizedAgentOutput`，`chat.py` 在成功路径持久化 assistant 消息并发送 `done`。

本次改动只扩展这条既有链路的输出字段，不新增 runtime 调用、不新增 LLM 依赖、不新增事件表。

## Goals / Non-Goals

**Goals:**

- 平台解析并归一化 `suggested_questions`，缺失/非法时降级为空数组，绝不影响主回答。
- 成功回答的建议问题落库到 assistant 消息，历史会话恢复后最后一条回答仍展示。
- SSE 以独立可选事件下发；API Key 调用同样收到但不写产品会话。
- 前端只在最新一条已完成回答下方展示 ≤3 个按钮，点击直接发送；失败/流式中/无建议不占位。

**Non-Goals:**

- 不做平台侧 LLM 生成、Dify 建议问题 API、独立建议表、点击埋点或后台配置。
- 不做建议问题的流式逐条展示，不做多轮历史消息的全部建议渲染。
- 不改变 `text`、`lead_deltas`、`followup_decision` 与既有 SSE 事件语义。
- 不处理线索跨会话等既有遗留问题。

## Decisions

### D1. 建议由 runtime 结构化输出承载（ADR-024）

`NormalizedDifyOutput` 增加 `suggested_questions: list[str] = []`；`to_public_dict()` 同步输出。平台不额外调用 LLM，也不调用 Dify 自带的 suggested-questions API。理由：复用同一次 workflow 调用，零额外时延/成本，且 Dify 侧已有 fail-branch 容错。

- 备选（拒绝）：平台侧二次 LLM 生成——新增 LLM 依赖、2–4s 时延，并与“一次 runtime 调用一条调用记录”的审计口径冲突。
- 备选（拒绝）：启用 Dify `suggested_questions_after_answer` 并调用独立 API——多一次 Dify 调用、话术不可控、版本依赖。

### D2. 平台侧统一收敛，不信任 provider

在 `NormalizedAgentOutput` 上做唯一不变量（所有 handler 共用）：仅保留字符串；`strip`；丢弃空串；稳定去重；最多 3 条；单条截断 60 字。Dify 归一化层只做“能解析成数组”的宽松解析，不做业务上限。理由：即使 Dify 工作流被替换或 prompt 漂移，平台输出契约仍稳定。

### D3. 建议持久化在 `conversation_message`

新增 `conversation_message.suggested_questions` JSON 列，与 `steps` 同模式（非空、默认 `[]`）。不新增建议表：

- 建议是单条 assistant 消息的展示属性，生命周期与消息一致；
- 查询历史消息时随 `ConversationMessageRead` 返回，无需额外 join；
- 调用记录侧通过 `agent_invocation_record.output` / `snapshot.runtime.dify_final_output` 保留审计。

迁移策略：先加可空列 → `UPDATE ... SET suggested_questions = JSON_ARRAY() WHERE ... IS NULL` 回填 → 改 `NOT NULL`；模型侧 `default=list`。`alembic check` 必须无漂移。

### D4. SSE 使用独立可选事件，放在 `done` 之前

成功路径顺序：answer/thought/node 增量 → assistant 消息 `update_message`（含建议） → `suggested_questions` 事件（仅非空） → `done`。

```json
{"event":"suggested_questions","suggested_questions":["问题1","问题2","问题3"]}
```

- 空数组不发事件，前端无事件即不展示；
- 失败/中断路径不发建议事件，assistant 消息 `suggested_questions` 保持 `[]`；
- API Key 路径没有产品会话，但仍然发送该事件（纯增量，旧消费方可忽略）；
- 事件名与字段名统一使用 `suggested_questions`，与 Dify 输出、DB 列、前端类型一致。

### D5. 前端只展示最新一条完整完成的回答

展示条件（全部满足）：

1. `msg.role === 'assistant'`；
2. `msg.id === messages[messages.length - 1].id`（该消息就是列表最后一条消息，其后没有更新的 user/assistant 消息）；
3. `!msg.isStreaming` 且 `msg.status === 'COMPLETED'`；
4. 打字机结束（`msg.displayContent === msg.content`），避免按钮边打字边插入造成跳动；
5. `msg.suggestedQuestions.length > 0`。

为什么是“列表最后一条消息”而不是“最后一条 COMPLETED assistant 消息”：

- 用户发出新一轮问题后，新 assistant 消息已在列表末尾但仍在流式（还不是 COMPLETED），按“最后一条 COMPLETED”判定会让旧按钮滞留；
- 新一轮发送失败、空 assistant 消息被 `send()` 移除后，列表末尾回到 user 消息，若只看“最后一条 COMPLETED”会让上一条回答的按钮重新出现，与错误提示同屏误导用户。

点击复用 `safeSend(question)`：停止播报、走现有 SSE/会话/调用记录链路，不预填输入框；`loading` / `restoringConversation` / `!canChat` 时按钮禁用。用户发出下一轮问题后，该消息不再是列表最后一条，旧按钮自然消失，不需要额外清理逻辑。

### D6. 隐藏 Dify 内部步骤

`getStepMeta` 对标题包含“推荐问题”的节点返回 `null`（覆盖“推荐问题生成”和“推荐问题生成兜底”），保证客户可见步骤数、历史恢复步骤明细与调用记录审计三处口径一致：审计保留，展示隐藏。Dify 节点标题需保持“推荐问题”前缀，作为跨系统约定写入设计。

### D7. 失败隔离

Dify 侧：`推荐问题生成` 失败 → fail-branch → 兜底代码节点返回 `[]`，主回答仍由「收尾编排」输出并进入聚合。
平台侧：字段缺失、类型错误、解析失败一律 `[]`；`streaming.py` 仅在 JSON 解析成功时保留结构化输出，解析失败仍按纯文本回答，不影响既有降级路径。

## 数据流

```text
Dify workflow
  → 收尾编排.text
  → 推荐问题生成.structured_output.suggested_questions（失败 → 兜底 []）
  → 输出聚合节点.result{text, lead_deltas, followup_decision, suggested_questions}
  → answer 节点输出 JSON
  → integrations/dify/streaming.py 解析 answer JSON
  → normalize_dify_final_output → NormalizedAgentOutput（平台不变量）
  → QaChatHandler.build_finish.output（含 suggested_questions）
  → endpoint：conversation_message.suggested_questions + SSE 事件 + done
  → 前端：Message.suggestedQuestions → 最新一条回答下方按钮
```

## 接口与数据契约

- `ConversationMessageCreate/Update/Read`：新增 `suggested_questions: list[str] = []`；`ConversationService.update_message` 对显式 `None` 归一为 `[]`（与 `steps` 同规则，避免读接口 500）。
- `StreamEvent`（前端）：`suggested_questions?: string[]`。
- `GET /conversations/{id}/messages` 与 `GET /conversations/current` 返回消息内含该字段；旧数据为 `[]`。
- `agent_invocation_record.output`：`{"answer": ..., "text": ..., "lead_deltas": ..., "followup_decision": ..., "suggested_questions": [...]}`；`snapshot.runtime.dify_final_output` 同步包含。
- SSE 文档新增事件行；既有事件不变。

## UI 规范

- 按钮置于 assistant 消息 Markdown 正文之后、语音播报按钮之前；宽度随气泡，换行不溢出。
- 视觉沿用现有「embed 引导问题」按钮语言：浅色背景、1px 边框、8px 圆角、hover 主色边框；桌面左对齐，移动端占满可用宽度。
- 每行一个按钮，最多 3 行；文本左对齐、箭头/图标可选；`aria-label` 可用问题原文。
- 不使用 `v-html` 渲染建议文本，Vue 插值转义即可。

## Risks / Trade-offs

- [Dify 输出字段缺失或工作流未同步] → 平台按空数组处理，无按钮但不报错；生产同步列为独立任务。
- [JSON 识别条件漏掉 suggestions] → `streaming.py` 的判断必须加入 `normalized_answer.suggested_questions`，否则某些路由 reason 为空时会退回纯文本并丢失建议；测试覆盖。
- [建议文案合规] → Dify prompt 已限制价格/承诺/联系方式；平台再做长度与数量截断，前端纯文本渲染。
- [存量消息迁移] → 可空加列 + 回填 + 改非空；`alembic check` 防漂移。
- [步骤标题变化导致内部节点暴露] → 设计约定标题含“推荐问题”，测试覆盖；若工作流改名需同步平台过滤规则。
- [旧 SSE 消费方] → 新事件为增量，旧消费方忽略；`docs/api.md` 与对接文档同步。
- [打字机时序] → 仅在打字机结束后展示，避免布局抖动；历史消息 `displayContent === content` 天然满足。

## Migration Plan

1. 合并 Dify 测试/生产工作流（生产同步前功能降级为无按钮）。
2. 后端先发布：字段解析/归一化/持久化/SSE 均为增量；旧前端忽略新事件。
3. 执行 Alembic migration（加列 → 回填 → 非空）；`alembic check` 无漂移。
4. 前端发布：无新事件时不展示，回滚只需回退前端。
5. 回滚：前端可独立回滚；后端字段与列保留不影响旧行为。Dify 工作流回滚后平台自动降级为无建议。

## Test Plan

后端：

- `test_dify_output.py`：正常数组、缺失、非数组、混合类型、嵌套 JSON / code fence、超长与重复。
- `test_agent_handler_dispatch.py`：平台不变量（去重/限 3/截 60）、`build_finish.output` 含建议、失败路径无建议。
- `test_conversation_service.py`：chat endpoint 成功流发出 `suggested_questions` 事件并落库；API Key 路径发事件但不建会话；失败路径不发事件；`suggested_questions=None` 归一 `[]`；旧消息读取为 `[]`。
- `alembic upgrade head` + `alembic check`。

前端：

- 列表最后一条消息（assistant + `COMPLETED` + 非流式 + 打字机结束）展示按钮；点击调用 `streamChat` 携带问题文本且不预填输入框。
- 流式中、FAILED/INTERRUPTED、空建议不展示；新一轮提问后旧按钮消失。
- 历史恢复最后一条消息展示；步骤列表不出现“推荐问题”节点。
- 375px / 1366px 无溢出，按钮不挤压输入区。

人工验收：

- 业务问答、query_link、lead_ack、fallback 四类回答各验证一次；Dify 建议节点故障注入一次，确认回答正常且无按钮、无报错。
