# agent-handler-dispatch

按 `agent.type` 分发对话流处理器（ChatHandler），使 chat endpoint 与调用记录/产品会话协作链路保持通用，不感知 runtime provider 专有类型。

## Purpose

支撑 ADR-014：在开发合同审查、报告抽取等 Agent 前补齐对话流编排抽象。问答类由 `QaChatHandler` 承载；新增非问答对话类 Agent 时注册新 handler 即可，无需改动 `POST /api/v1/chat/{agent_code}` 的通用链路。
## Requirements
### Requirement: 按 agent.type 分发对话流处理器

平台 SHALL 维护**对话流**处理器注册表（ChatHandlerRegistry），按 `agent.type` 选择 **ChatHandler**。问答类 Agent（`AgentType.QA` 或未明确类型回退为问答）由 `QaChatHandler` 承载对话流逻辑。新增非问答**对话类** Agent 时 MUST 实现同一 ChatHandler 协议并在 ChatHandlerRegistry 登记，且无需改动通用 chat endpoint、`agent_invocation_record` 写入和产品会话协作逻辑。

ChatHandler 协议 MUST 只依赖平台自有类型（`AgentRuntimeChunk`、`AgentRuntimeRequest`、`Agent` 等），不得直接 import `app.integrations.dify.*`。

ChatHandlerRegistry MUST 为每次 chat 调用创建新的 handler 实例（工厂模式），禁止跨请求复用持有流式累积状态的 handler。

任务型 Agent（例如 `CONTRACT_REVIEW`）MUST NOT 注册为 ChatHandler 的静默回退目标；其执行走 TaskHandler 能力，不经由 `POST /api/v1/chat/{agent_code}` 的对话流协议。

#### Scenario: 问答 Agent 走问答处理器

- **WHEN** 调用 `POST /api/v1/chat/{agent_code}`，且该 Agent `type` 为问答类（或未指定回退为问答）
- **THEN** 平台选中 `QaChatHandler` 承载流式逻辑，SSE 事件结构（answer/thought/node/message_id/conversation_id/done/error）与重构前保持一致

#### Scenario: 未注册对话流 Agent 类型被拒绝

- **WHEN** 调用某 Agent，其 `type` 在 ChatHandlerRegistry 中不存在
- **THEN** 平台返回明确错误（不退化为问答 ChatHandler），并标识为不支持的 agent type；不产生半完成的 `agent_invocation_record`

#### Scenario: 新增对话类 Agent 类型不改 endpoint

- **WHEN** 后续新增一个非问答对话类 Agent 类型（例如结构化对话），并已在 ChatHandlerRegistry 登记其 ChatHandler
- **THEN** 该 Agent 通过同一 `POST /api/v1/chat/{agent_code}` 入口工作，endpoint 代码、调用记录写入与产品会话协作代码无需改动

#### Scenario: 并发请求 ChatHandler 状态隔离

- **WHEN** 两个并发 chat 请求分别 `select` 同一 agent type 的 ChatHandler
- **THEN** 两次 `select` 返回不同实例；各自累积的 answer / node_trace / runtime 快照互不影响

#### Scenario: 合同审查类型不走 chat 对话流

- **WHEN** Agent `type` 为 `CONTRACT_REVIEW` 且调用方误用 chat 入口或 ChatHandlerRegistry 查询该 type
- **THEN** ChatHandlerRegistry 不将其当作 QA 成功执行；合同审查执行 MUST 使用任务型 API 与 TaskHandler

### Requirement: ChatHandler 命名与任务型边界

平台文档与规格 MUST 将对话流处理器明确称为 ChatHandler（含 ChatHandlerRegistry、QaChatHandler），与 TaskHandler 并列。实现模块路径可保持 `modules/agent/handlers/`，但表述不得将任务型执行器称为 ChatHandler。

#### Scenario: 规格与模块说明使用 ChatHandler 用语

- **WHEN** 阅读 agent-handler-dispatch 能力说明或 handlers 包文档
- **THEN** 明确其为对话流 ChatHandler 抽象，并指向任务型能力由 TaskHandler 承担

### Requirement: 处理器协议不得泄漏 runtime provider

对话流处理器协议 MUST 只以 `AgentRuntimeChunk` / `AgentRuntimeRequest` / 平台自有归一化输出类型作为输入输出，不得把 `DifyChatChunk`、`NormalizedDifyOutput`、`DifyIntegrationError` 等 `app.integrations.dify.*` 专有类型暴露给 endpoint 或 handler 调用方。

#### Scenario: chat endpoint 不 import Dify 专有类型

- **WHEN** 检查 `backend/app/api/v1/endpoints/chat.py` 的 import 段
- **THEN** 不出现 `from app.integrations.dify.*`、不出现 `NormalizedDifyOutput` / `normalize_dify_final_output` / `DifyIntegrationError`

#### Scenario: runtime 错误以平台错误呈现

- **WHEN** runtime provider 返回 error
- **THEN** 处理器以平台自有错误类型上抛，endpoint 输出统一 `error` SSE 事件，不向客户端泄漏 Dify 原始敏感响应

### Requirement: 通用调用链保留调用记录与产品会话协作

处理器 MUST 与 endpoint 协作维护 `agent_invocation_record` 的 `retrieval` / `model` / `runtime` 三段快照结构（ADR-005 / ADR-013），并维护登录用户产品会话的创建、assistant 消息状态流转、`provider_conversation_id` 同步。客户端断开 MUST 将调用记录标记为 `FAILED` 且 `error_code=CLIENT_DISCONNECTED`。

#### Scenario: 调用记录三段快照保持稳定

- **WHEN** 完成一次问答 Agent 调用
- **THEN** `agent_invocation_record.snapshot` 仍含 `retrieval` / `model` / `runtime` 三个顶层子键，`runtime` 子键保留 `runtime_type`、`runtime_app_id`、`node_trace`、`dify_metadata`、`dify_final_output`、`lead_capture_result`（启用线索收集时）

#### Scenario: 客户端断开仍标记失败

- **WHEN** 客户端在流式响应过程中主动断开
- **THEN** 调用记录被更新为 `FAILED`，`error_code=CLIENT_DISCONNECTED`；assistant 消息状态更新为 `INTERRUPTED`（登录用户场景）

#### Scenario: 产品会话只服务登录用户

- **WHEN** 调用方为 API Key（非 `CallerType.USER`）
- **THEN** 不创建 `conversation` / `conversation_message`，仍写 `agent_invocation_record`

### Requirement: 问答输出携带推荐追问

问答 Agent 的 runtime 最终输出 MAY 携带 `suggested_questions`（字符串数组）。平台 MUST 在 `NormalizedAgentOutput` 中统一收敛：仅保留字符串、去除首尾空白、稳定去重、最多 3 条、单条最多 60 字；字段缺失、类型非法或解析失败 MUST 按空数组处理，且 MUST NOT 影响 `text` / `lead_deltas` / `followup_decision` 的输出。

登录用户路径 MUST 将建议写入对应 assistant 消息的 `conversation_message.suggested_questions`。成功流 MUST 在 assistant 消息持久化完成后、`done` 之前发送可选 SSE 事件：

```json
{"event":"suggested_questions","suggested_questions":["问题1","问题2","问题3"]}
```

空数组 MUST NOT 发送该事件。建议 MUST NOT 拼入 `text`，不得进入 Markdown 渲染或 TTS。API Key 路径不写产品会话，但 MUST 同样发送该事件。失败或客户端中断路径 MUST NOT 发送建议事件，assistant 消息建议保持空数组。调用记录 `output` MUST 包含平台归一化后的 `suggested_questions`，便于审计。

#### Scenario: 正常返回建议

- **WHEN** Dify 最终输出包含合法的 `suggested_questions` 数组
- **THEN** 平台归一化后最多保留 3 条字符串
- **AND** 在 `done` 之前发送一次 `suggested_questions` 事件
- **AND** assistant 消息落库包含相同数组
- **AND** 调用记录 `output` 包含该数组

#### Scenario: 无建议或字段非法

- **WHEN** Dify 输出缺少 `suggested_questions`，或值不是字符串数组，或全部为空串
- **THEN** 平台按空数组处理
- **AND** 不发送 `suggested_questions` 事件
- **AND** `text` / `lead_deltas` / `followup_decision` 与既有行为一致
- **AND** 用户不看到错误提示

#### Scenario: 建议生成失败

- **WHEN** Dify「推荐问题生成」节点失败并进入 fail-branch
- **THEN** 主回答仍正常返回
- **AND** `suggested_questions` 为空数组，不发送事件
- **AND** 不因建议失败把调用记录标记为失败

#### Scenario: API Key 调用

- **WHEN** 调用方为 API Key
- **THEN** 不创建 `conversation` / `conversation_message`
- **AND** 成功流仍发送 `suggested_questions` 事件（如非空）
- **AND** 既有 answer/thought/node/done 事件语义不变

#### Scenario: 历史会话恢复

- **WHEN** 登录用户读取历史会话消息
- **THEN** assistant 消息返回持久化的 `suggested_questions` 数组
- **AND** 旧消息或迁移前数据返回空数组，不导致读取失败

#### Scenario: 失败或中断

- **WHEN** 流式调用失败或客户端断开
- **THEN** 不发送 `suggested_questions` 事件
- **AND** assistant 消息 `suggested_questions` 保持空数组
- **AND** 调用记录失败/中断状态与既有契约一致
