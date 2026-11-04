## ADDED Requirements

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
