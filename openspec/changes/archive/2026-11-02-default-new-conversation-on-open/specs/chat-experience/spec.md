## ADDED Requirements

### Requirement: 对话页进入默认新会话

用户打开聊天页时 MUST 默认进入新会话草稿，MUST NOT 自动恢复最近一次会话。恢复历史会话 MUST 只能由显式入口触发：URL 携带 `conversation_id`、用户点击侧栏历史会话，或刷新当前已打开的会话。新会话草稿 MUST NOT 在发送首条消息前创建数据库会话。

#### Scenario: 普通对话页无参数进入

- **WHEN** 已登录用户打开 `/chat` 且 URL 不含 `conversation_id`
- **THEN** 页面显示空会话欢迎态“请提问”
- **AND** 不请求 `GET /api/v1/conversations/current`
- **AND** 侧栏历史会话列表照常加载
- **AND** 用户可点击侧栏历史会话显式恢复

#### Scenario: 嵌入对话页无参数进入

- **WHEN** embed session 鉴权成功且 URL 不含 `conversation_id`
- **THEN** 页面显示欢迎词与 5 个引导问题
- **AND** 不恢复上一次会话
- **AND** 用户发送首条消息后进入新会话

#### Scenario: 点击历史会话恢复

- **WHEN** 用户在侧栏点击某个历史会话
- **THEN** 页面恢复该会话的消息
- **AND** URL 同步该 `conversation_id`
- **AND** 后续消息继续使用该会话

#### Scenario: URL 深链恢复

- **WHEN** 用户打开带 `?conversation_id=<id>` 的聊天页
- **THEN** 页面恢复该会话的消息

#### Scenario: 刷新当前会话

- **WHEN** 用户刷新一个 URL 已带 `conversation_id` 的聊天页
- **THEN** 页面恢复该会话，不进入新会话草稿

#### Scenario: embed 重新打开

- **WHEN** iframe 以固定 `src`（不含 `conversation_id`）重新加载
- **THEN** 页面进入新会话草稿
- **AND** 不恢复上一客户或上一次会话

#### Scenario: 新会话首条消息

- **WHEN** 用户在新会话草稿中发送第一条消息
- **THEN** 请求携带 `start_new_conversation=true`
- **AND** 后端创建新会话并返回新的 `conversation_id`
- **AND** 后续消息不再携带 `start_new_conversation`

#### Scenario: 删除当前会话

- **WHEN** 用户删除当前正在查看的会话
- **THEN** 页面进入新会话草稿
- **AND** URL 中的 `conversation_id` 被清除

## MODIFIED Requirements

### Requirement: 会话操作失败

聊天页切换或删除会话失败时，用户可见错误提示 MUST 使用统一文案“抱歉，出错了”。具体 HTTP 状态、权限原因、运行时原因、provider 原文和内部异常信息 MUST NOT 通过聊天页错误提示暴露给用户。恢复会话失败 MUST NOT 弹用户可见错误：失败源于“会话不存在或已删除”（404）时页面 MUST 清除 URL 中的失效 `conversation_id` 并进入新会话草稿，不得回退加载其他历史会话；失败源于登录态失效（401）时页面 MUST 清理登录态并跳转登录页。

#### Scenario: 切换会话失败

- **WHEN** 用户在聊天页切换到某历史会话失败（非 404 恢复场景）
- **THEN** 用户可见错误提示为“抱歉，出错了”

#### Scenario: 删除会话失败

- **WHEN** 用户在聊天页删除某会话失败
- **THEN** 用户可见错误提示为“抱歉，出错了”

#### Scenario: 恢复失效会话回退

- **WHEN** 恢复会话时 URL 中的 `conversation_id` 指向不存在或已删除的会话（404）
- **THEN** 页面不弹“抱歉，出错了”
- **AND** 清除 URL 中的 `conversation_id`
- **AND** 进入新会话草稿状态，不加载任何历史会话

#### Scenario: 恢复会话鉴权过期

- **WHEN** 恢复会话时后端返回 401
- **THEN** 页面不弹“抱歉，出错了”
- **AND** 清理登录态并跳转 `/login`

#### Scenario: 排障信息保留在后端

- **WHEN** 任意聊天页错误发生
- **THEN** 后端错误码、日志、SSE 事件和 `agent_invocation_record` 继续按既有契约记录真实原因
- **AND** 本需求只改变前端用户可见文案与恢复回退行为，不吞掉服务端审计信息

### Requirement: 空会话不出现在历史列表

用户点击“新对话”或首次进入聊天页时 MUST NOT 立即创建数据库会话；只有实际发送第一条消息时才创建并持久化会话。当前会话与历史会话查询 MUST 只返回至少包含一条消息的会话。

#### Scenario: 点击新对话但未发送

- **WHEN** 用户在已有会话中点击“新对话”且未发送消息
- **THEN** 页面显示空会话欢迎区
- **AND** 不创建新的 conversation 记录
- **AND** 历史会话列表不新增“新对话”项

#### Scenario: 进入聊天页但未发送

- **WHEN** 用户打开 `/chat` 或 `/embed/chat`，URL 不含 `conversation_id`，且未发送消息
- **THEN** 页面显示空会话欢迎区
- **AND** 不创建 conversation 记录
- **AND** 不请求 `GET /api/v1/conversations/current` 自动恢复最近会话

#### Scenario: 新对话首次发送

- **WHEN** 用户在本地新对话中发送第一条消息
- **THEN** 后端创建新会话并写入用户消息
- **AND** 不复用点击新对话前的历史会话
- **AND** 返回的新 conversation_id 用于后续消息和历史展示

#### Scenario: 空会话从历史查询排除

- **WHEN** 数据库中存在没有任何消息的 conversation
- **THEN** `GET /api/v1/conversations` 的 items 与 total 均不包含该会话
- **AND** `GET /api/v1/conversations/current` 不返回该会话
