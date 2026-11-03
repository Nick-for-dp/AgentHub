# conversation-restore-resilience

聊天页恢复历史会话时的容错回退、鉴权重定向与后端会话消息数据完整性规范。

## Purpose

保证外部客户打开聊天页恢复历史会话时，对失效会话 ID、过期登录态与后端异常数据具备确定性容错：不因 URL 残留旧 ID 弹错、不因会话过期卡在页面、不向 `conversation_message.steps` 写入 NULL。
## Requirements
### Requirement: 会话恢复对失效会话 ID 容错回退

聊天页恢复历史会话时，若 URL 中的 `conversation_id` 指向不存在或已删除的会话（后端返回 404），页面 MUST NOT 视为硬错误，MUST 清除 URL 中的失效 `conversation_id`，并进入新会话草稿状态，MUST NOT 回退加载其他历史会话或最近会话；MUST NOT 弹用户可见错误。

#### Scenario: URL 残留已删除会话 ID

- **WHEN** 用户打开带 `conversation_id` 的聊天页 URL，且该会话已被删除或不存在（恢复接口返回 404）
- **THEN** 页面清除 URL 中的 `conversation_id`
- **AND** 进入新会话草稿状态，可正常发起新对话
- **AND** 不加载该 Agent 下的其他历史会话
- **AND** 不显示“抱歉，出错了”

#### Scenario: 失效会话 ID 与最近会话并存

- **WHEN** 用户打开带失效 `conversation_id` 的聊天页 URL，且该用户在该 Agent 下存在其他 ACTIVE 会话
- **THEN** 页面仍进入新会话草稿状态
- **AND** 不自动加载最近一条 ACTIVE 会话
- **AND** 用户可从侧栏显式点击历史会话进入

#### Scenario: URL 残留失效会话 ID 且无当前会话

- **WHEN** 用户打开带失效 `conversation_id` 的聊天页 URL，且该用户在该 Agent 下没有任何 ACTIVE 会话
- **THEN** 页面清除 URL 中的 `conversation_id`
- **AND** 进入空会话状态，可正常发起新对话
- **AND** 不显示“抱歉，出错了”

### Requirement: 会话恢复 401 重定向

非 embed 模式聊天页恢复会话收到 401 时，页面 MUST 清理失效登录态并跳转登录页，与发送消息路径行为一致；MUST NOT 展示“抱歉，出错了”等用户可见错误提示——跳转登录页本身即为用户可理解的反馈。

#### Scenario: 非 embed 恢复会话鉴权过期

- **WHEN** 普通登录用户打开聊天页恢复会话，后端返回 401
- **THEN** 页面清理失效登录态并跳转 `/login`
- **AND** 不显示任何用户可见错误提示

### Requirement: 会话消息 steps 拒绝 NULL 写入

后端更新会话消息时，显式传入的 `steps` 为 NULL MUST 归一化为空列表再落库，禁止向 `conversation_message.steps` 写入 NULL。

#### Scenario: steps 显式传 NULL

- **WHEN** 更新会话消息且 `steps` 字段显式传入 `null`
- **THEN** 落库值为空列表 `[]`
- **AND** 后续读取该消息的 steps 校验不因 NULL 失败

### Requirement: 会话恢复期间的用户接管

聊天页在恢复历史会话的窗口内 MUST 阻止用户发起新的对话请求（此时本地尚无会话 ID，发送会误建新会话并被晚到的恢复结果覆盖）。用户在恢复窗口内通过点击历史会话或 `+` 新对话接管当前界面后，晚到的恢复成功或失败结果 MUST NOT 覆盖、清空用户已接管的会话与消息，MUST NOT 弹出错误提示。

#### Scenario: 恢复期间尝试发送

- **WHEN** 深链恢复尚未完成，用户输入内容后点击发送或按回车
- **THEN** 页面不发起 `POST /api/v1/chat/{agent_code}` 请求
- **AND** 发送按钮保持禁用，输入框保持可编辑
- **AND** 恢复完成后再次发送时正常续接恢复出的会话

#### Scenario: 恢复期间点击历史会话

- **WHEN** 深链会话 A 的恢复尚未完成，用户点击历史会话 B 且 B 已渲染
- **THEN** A 晚到的成功响应 MUST NOT 把界面覆盖回 A
- **AND** 页面保持 B 的消息与 URL

#### Scenario: 恢复期间点击历史会话后恢复失败

- **WHEN** 深链会话 A 的恢复尚未完成，用户已点击历史会话 B，随后 A 的恢复返回 500 或网络错误
- **THEN** 页面保持 B 的消息，MUST NOT 清空为“请提问”草稿
- **AND** 不显示“抱歉，出错了”

#### Scenario: 恢复或切换未完成时点击新对话

- **WHEN** 深链恢复或历史会话切换尚未完成，用户点击 `+`
- **THEN** 页面进入新会话草稿并清除 URL 中的 `conversation_id`
- **AND** 在途恢复或切换的结果 MUST NOT 再把页面拉回历史会话
