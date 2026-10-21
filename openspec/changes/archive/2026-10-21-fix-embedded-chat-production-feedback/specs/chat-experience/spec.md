## ADDED Requirements

### Requirement: 嵌入对话页按 iframe 宽度自适应

embed 对话页 MUST 根据 iframe 自身宽度切换布局。宽度在 768px 及以上但不足以容纳侧栏和主面板时，MUST 默认收起历史侧栏并以抽屉方式打开，主聊天面板 MUST 占满可用宽度且不得产生横向裁切。

#### Scenario: 非全屏 iframe 使用紧凑布局

- **WHEN** iframe 内部宽度在 768px 到 1179px 之间
- **THEN** 历史侧栏默认收起
- **AND** 聊天面板占满 iframe 可用宽度
- **AND** 欢迎词、5 个引导问题、消息和输入区均无横向裁切或重叠

#### Scenario: 宽屏 iframe 保留双栏

- **WHEN** iframe 内部宽度不小于 1180px
- **THEN** 历史侧栏与聊天面板按现有桌面布局并排显示

#### Scenario: 普通聊天页布局不变

- **WHEN** 用户打开普通 `/chat`
- **THEN** 现有桌面双栏和移动端布局断点保持不变

### Requirement: 工作流摘要与流生命周期一致

工作流摘要状态 MUST 以当前 SSE 流是否仍在进行为准。回答流正常结束后，即使节点展示动画或定时器尚未完成，摘要也 MUST 显示“已完成”。消息级失败或失败节点 MUST 优先显示失败，流级错误 MUST NOT 被误显示为“已完成”。

#### Scenario: 回答完成但节点动画尚未结束

- **WHEN** Agent 答案已经结束且 `message.isStreaming` 为 false，但某个步骤仍因前端动画显示 running
- **THEN** 工作流摘要显示“已完成”
- **AND** 用户无需点击步骤即可看到正确完成状态

#### Scenario: 流仍在进行

- **WHEN** SSE 流仍在接收中
- **THEN** 工作流摘要显示“正在搜索”

#### Scenario: 节点失败

- **WHEN** 任意步骤状态为 failed
- **THEN** 工作流摘要优先显示“工作流执行失败”

#### Scenario: 流级错误发生在节点事件之后

- **WHEN** SSE 已产生工作流节点事件，随后发生 error、网络中断或其他发送流失败
- **THEN** 工作流摘要显示“工作流执行失败”
- **AND** 不显示“已完成”
- **AND** 继续执行既有核心错误提示和鉴权恢复逻辑

#### Scenario: 恢复历史失败消息

- **WHEN** 历史 assistant 消息的后端状态为 FAILED 或 INTERRUPTED
- **THEN** 工作流摘要显示“工作流执行失败”

#### Scenario: 恢复历史完成消息

- **WHEN** 历史 assistant 消息的后端状态为 COMPLETED
- **THEN** 工作流摘要显示“已完成”

### Requirement: 空会话不出现在历史列表

用户点击“新对话”时 MUST NOT 立即创建数据库会话；只有实际发送第一条消息时才创建并持久化会话。当前会话与历史会话查询 MUST 只返回至少包含一条消息的会话。

#### Scenario: 点击新对话但未发送

- **WHEN** 用户在已有会话中点击“新对话”且未发送消息
- **THEN** 页面显示空会话欢迎区
- **AND** 不创建新的 conversation 记录
- **AND** 历史会话列表不新增“新对话”项

#### Scenario: 新对话首次发送

- **WHEN** 用户在本地新对话中发送第一条消息
- **THEN** 后端创建新会话并写入用户消息
- **AND** 不复用点击新对话前的历史会话
- **AND** 返回的新 conversation_id 用于后续消息和历史展示

#### Scenario: 空会话从历史查询排除

- **WHEN** 数据库中存在没有任何消息的 conversation
- **THEN** `GET /api/v1/conversations` 的 items 与 total 均不包含该会话
- **AND** `GET /api/v1/conversations/current` 不返回该会话

### Requirement: 仅核心对话故障显示错误提示

embed 旧会话恢复与父页面 token exchange MUST 串行协调或使用代际校验。旧 Cookie 被撤销、旧恢复请求迟到时 MUST 忽略其响应。任何不影响用户提问、获得回答、语音输入或语音播报的辅助操作失败 MUST NOT 显示“抱歉，出错了”。

发送问题最终失败、核心对话被 403/503/网络错误阻断或语音输入失败时，MUST 继续显示统一错误。语音播报失败 MUST NOT 阻断文字对话，也不新增全局错误横幅。

#### Scenario: 旧会话恢复与新 token exchange 并发

- **WHEN** 页面先用旧 embed Cookie 恢复会话，同时父页面发送新 token 并完成 exchange
- **THEN** 旧恢复请求的 401/迟到结果被忽略
- **AND** 页面使用新 session 恢复当前会话
- **AND** 不显示“抱歉，出错了”

#### Scenario: 初始会话恢复失败

- **WHEN** 页面首次加载恢复已有会话时发生非最终鉴权的 403、500 或网络错误
- **THEN** 页面安全回退到空会话且保持可聊天
- **AND** 用户不看到“抱歉，出错了”

#### Scenario: 历史操作失败但当前会话可用

- **WHEN** 历史列表刷新、切换会话或删除会话失败，但当前会话仍可继续提问和获得回答
- **THEN** 页面不显示“抱歉，出错了”
- **AND** 保留当前会话和可用输入区
- **AND** 切换失败时 UI 不指向未成功打开的目标会话

#### Scenario: 自动鉴权恢复成功

- **WHEN** 聊天请求或 embed 会话返回 401，但自动 token 重取或登录恢复成功
- **THEN** 页面不显示“抱歉，出错了”
- **AND** 用户可继续当前对话

#### Scenario: 最终鉴权失败

- **WHEN** 新 token exchange 失败，或最终有效会话鉴权仍不可用并阻断当前对话
- **THEN** 显示“抱歉，出错了”
- **AND** 继续使用 `AGENTHUB_AUTH_REQUIRED` 流程

#### Scenario: 核心对话失败

- **WHEN** 发送问题最终失败，或 403/503/网络错误导致用户无法获得回答
- **THEN** 显示“抱歉，出错了”

#### Scenario: 语音输入失败

- **WHEN** 语音输入失败
- **THEN** 显示“抱歉，出错了”

#### Scenario: 语音播报失败

- **WHEN** 语音播报失败
- **THEN** 文字问答和输入区保持可用
- **AND** 不新增全局“抱歉，出错了”横幅
- **AND** 播报控件维持可恢复状态
