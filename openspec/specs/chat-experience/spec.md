# chat-experience

面向外部客户的聊天页状态文案、工作流信息层级和错误提示规范。

## Purpose

保证 AgentHub 对话前端以简洁、客户可理解的方式呈现登录引导、空会话、工作流运行状态和错误结果，不暴露 Agent code、内部状态码、runtime/provider 原文或内部异常。
## Requirements
### Requirement: 对话页使用客户向状态文案

聊天页 MUST 使用面向外部客户的简洁文案，不向用户暴露 Agent code 或不适用于所有嵌入场景的“官网”语境。

#### Scenario: 未登录 embed 对话页

- **WHEN** 用户以 embed 模式打开聊天页且尚未建立 embed session
- **THEN** 页面显示“请先登录”
- **AND** 不显示“请先登录官网”

#### Scenario: 未登录普通对话页

- **WHEN** 用户打开普通 `/chat` 页面且未登录
- **THEN** 页面显示“请先登录”登录入口

#### Scenario: 空会话欢迎

- **WHEN** 用户可聊天且当前会话没有消息、也未被 loading 状态占用
- **THEN** 欢迎语显示“请提问”
- **AND** 不向用户显示 `agentCode`、`qa` 或“Agent”技术标识

### Requirement: 嵌入对话页空会话提供欢迎词和引导问题

`/embed/chat` 在已授权且无消息时 MUST 显示欢迎词“您好！我是物产物流的服务顾问，很高兴为您服务。请问您是否有仓储、运输、供应链等服务的需求吗？”和以下 5 个引导问题：

1. 我的库存有多少？
2. 我要预开单
3. 我要查出库记录
4. 我要查过户记录
5. 我要查加工任务单

普通 `/chat` MUST 保持“请提问”空会话文案。引导问题 MUST 通过现有 Agent 问答链路发送，不得使用独立固定答案或新增后端接口。

#### Scenario: 嵌入空会话展示欢迎区

- **WHEN** embed session 已建立，聊天页可聊天且当前会话没有消息
- **THEN** 页面顶部居中显示完整欢迎词
- **AND** 欢迎词下方严格按“我的库存有多少？、我要预开单、我要查出库记录、我要查过户记录、我要查加工任务单”的顺序显示 5 个引导问题

#### Scenario: 普通对话页不受影响

- **WHEN** 登录用户打开普通 `/chat` 且当前会话没有消息
- **THEN** 页面继续显示“请提问”
- **AND** 不显示 embed 欢迎词或引导问题

#### Scenario: 点击引导问题

- **WHEN** 用户点击某个引导问题
- **THEN** 平台以该问题文本调用现有 `streamChat`
- **AND** 用户消息和 Agent 回答进入现有消息与会话链路
- **AND** 输入框不被预填
- **AND** 欢迎区在消息出现后隐藏

#### Scenario: 防止重复发送

- **WHEN** 用户快速连续点击引导问题
- **THEN** 在第一次请求进入 loading 后，后续点击不再发起请求

#### Scenario: 会话恢复期间不可误触

- **WHEN** embed 页面正在恢复当前会话
- **THEN** 引导问题不可点击

#### Scenario: 引导问答失败

- **WHEN** 引导问题请求发生请求、流式或鉴权错误
- **THEN** 继续使用聊天页统一错误提示和既有鉴权恢复行为

#### Scenario: 输入区保持不变

- **WHEN** 渲染 embed 欢迎区和引导问题
- **THEN** 输入框、发送按钮和语音按钮保持现有结构和视觉风格
- **AND** 不新增快捷功能或对话模式按钮

### Requirement: 工作流过程默认折叠且运行文案面向客户

聊天页 MUST 默认隐藏助手消息的工作流节点明细，但 MUST 保留工作流摘要供用户了解运行状态并手动展开明细。工作流完成后摘要标题 MUST 为“已完成”，且 MUST NOT 显示“最近完成：…”副标题。

#### Scenario: 新问题开始工作流

- **WHEN** 用户发送问题并开始接收节点事件
- **THEN** 工作流摘要可见，节点明细默认不展开
- **AND** 运行中摘要标题显示“正在搜索”

#### Scenario: 恢复历史助手消息

- **WHEN** 用户恢复、切换或重新加载包含工作流步骤的助手消息
- **THEN** 节点明细默认不展开
- **AND** 用户点击工作流摘要后可展开并查看步骤

#### Scenario: 工作流结束状态

- **WHEN** 工作流完成或失败
- **THEN** 完成摘要标题显示“已完成”，保留步数且不显示“最近完成：…”副标题
- **AND** 失败摘要标题保持“工作流执行失败”

### Requirement: 聊天页错误提示统一

聊天页遇到请求、流式、鉴权、会话或语音错误时，所有用户可见错误提示 MUST 使用统一文案“抱歉，出错了”。具体 HTTP 状态、权限原因、运行时原因、provider 原文和内部异常信息 MUST NOT 通过聊天页错误提示暴露给用户。

#### Scenario: 流式调用失败

- **WHEN** 聊天请求返回 4xx、5xx、网络错误或 SSE `error` 事件
- **THEN** 聊天页用户可见错误提示为“抱歉，出错了”
- **AND** 不展示具体状态码、后端 message、Dify/provider 原文或内部异常

#### Scenario: 鉴权过期

- **WHEN** 普通登录态或 embed session 在聊天过程中过期
- **THEN** 用户可见错误提示为“抱歉，出错了”
- **AND** 普通登录态仍执行登录态清理与重定向
- **AND** embed 模式仍执行 token 重取

#### Scenario: 语音输入失败

- **WHEN** 浏览器麦克风权限、录音或转写失败
- **THEN** 用户可见错误提示为“抱歉，出错了”

#### Scenario: 排障信息保留在后端

- **WHEN** 任意聊天页错误发生
- **THEN** 后端错误码、日志、SSE 事件和 `agent_invocation_record` 继续按既有契约记录真实原因
- **AND** 本需求只改变前端用户可见文案，不吞掉服务端审计信息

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

### Requirement: 错误显示统一不改变恢复行为

统一错误提示 MUST 只影响展示文本，不得删除或绕过既有鉴权、权限、会话和请求状态收敛逻辑。

#### Scenario: 401 恢复控制流保持

- **WHEN** 聊天请求返回 401
- **THEN** 普通模式仍清理失效登录态并跳转登录页
- **AND** embed 模式仍请求新 token，页面提示仅替换为“抱歉，出错了”

#### Scenario: 403 与 503 控制流保持

- **WHEN** 聊天请求返回 403 或 503
- **THEN** 请求结束、loading 状态收敛和会话列表刷新逻辑保持原行为
- **AND** 用户只看到“抱歉，出错了”

### Requirement: 嵌入对话页按 iframe 宽度自适应

embed 对话页 MUST 根据 iframe 自身宽度切换布局。宽度在 768px 到 1179px 时 MUST 默认收起历史侧栏并以抽屉方式打开，主聊天面板 MUST 占满可用宽度且不得产生横向裁切；宽度不小于 1180px 时保留并排双栏。普通 `/chat` 布局断点不变。

#### Scenario: 非全屏 iframe 使用紧凑布局

- **WHEN** iframe 内部宽度在 768px 到 1179px 之间
- **THEN** 历史侧栏默认收起
- **AND** 聊天面板占满 iframe 可用宽度
- **AND** 欢迎词、引导问题、消息和输入区均无横向裁切或重叠

#### Scenario: 宽屏 iframe 保留双栏

- **WHEN** iframe 内部宽度不小于 1180px
- **THEN** 历史侧栏与聊天面板并排显示

#### Scenario: 普通聊天页布局不变

- **WHEN** 用户打开普通 `/chat`
- **THEN** 现有桌面双栏和移动端布局断点保持不变

### Requirement: 工作流摘要与流生命周期一致

工作流摘要状态 MUST 以当前 SSE 流是否仍在进行为准。回答流正常结束后，即使节点展示动画尚未完成，摘要也 MUST 显示“已完成”。消息级失败或失败节点 MUST 优先显示失败，流级错误 MUST NOT 被误显示为“已完成”。

#### Scenario: 回答完成但节点动画尚未结束

- **WHEN** Agent 答案已经结束且 `message.isStreaming` 为 false，但某步骤仍因前端动画显示 running
- **THEN** 工作流摘要显示“已完成”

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

### Requirement: 仅核心对话故障显示错误提示

embed 旧会话恢复与父页面 token exchange MUST 使用代际校验。旧 Cookie 被撤销、旧恢复请求迟到时 MUST 忽略其响应。任何不影响提问、获得回答、语音输入或语音播报的辅助操作失败 MUST NOT 显示“抱歉，出错了”。发送问题最终失败、403/503/网络错误阻断当前回答或语音输入失败时 MUST 继续显示统一错误。语音播报失败 MUST NOT 阻断文字对话，也不新增全局错误横幅。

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

### Requirement: 回答下方展示推荐追问

聊天页 MUST 仅在**当前列表最后一条消息**处展示推荐追问按钮，最多 3 个。展示条件 MUST 同时满足：该消息就是列表最后一条消息（其后没有更新的 user 或 assistant 消息）、角色为 assistant、状态 `COMPLETED`、不在流式中、打字机已展示完整内容、且 `suggested_questions` 非空。

按钮 MUST 使用语义化可点击元素，文本为建议问题原文，不得使用 `v-html` 渲染。点击按钮 MUST 复用现有发送链路把该问题作为新一轮用户消息发送，MUST NOT 预填输入框、不得新增固定答案或第二套 SSE 处理。`loading`、会话恢复中或不可聊天时按钮 MUST 禁用。

无建议、流式中、失败（`FAILED`）或中断（`INTERRUPTED`）消息 MUST NOT 展示按钮或占位。历史会话恢复后，若列表最后一条消息是包含建议的 assistant 消息，其建议问题 MUST 从消息数据恢复展示。用户发出新一轮问题后，旧消息不再是列表最后一条，其按钮 MUST 不再展示；新一轮发送失败且空 assistant 消息被移除时，列表末尾回到 user 消息，上一条回答的按钮 MUST NOT 重新出现。

Dify 的「推荐问题生成」「推荐问题生成兜底」步骤 MUST NOT 出现在客户可见的工作流步骤中；调用记录仍按既有契约保留节点轨迹。

#### Scenario: 正常展示与点击

- **WHEN** 列表最后一条消息是已完成且包含非空建议的 assistant 消息
- **THEN** 在该消息正文下方展示最多 3 个建议按钮
- **AND** 点击某个按钮后，以该按钮文本调用现有 `streamChat`
- **AND** 用户消息与回答进入既有会话/调用记录链路
- **AND** 输入框不被预填

#### Scenario: 无建议

- **WHEN** 列表最后一条消息是 assistant 消息，且其 `suggested_questions` 为空数组
- **THEN** 不展示按钮、不占位、不改变消息气泡高度

#### Scenario: 流式中或失败

- **WHEN** assistant 消息仍在流式中，或其状态为 `FAILED` / `INTERRUPTED`
- **THEN** 不展示建议按钮
- **AND** 不因建议缺失改变既有错误提示与工作流摘要行为

#### Scenario: 仅最新一条

- **WHEN** 用户点击建议或发送新一轮问题，列表末尾出现新的 assistant 消息
- **THEN** 仅新消息在完成后展示其建议
- **AND** 上一条回答的建议按钮不再展示

#### Scenario: 新一轮发送失败

- **WHEN** 用户发出新一轮问题后请求失败，且空 assistant 消息被移除，列表末尾回到该 user 消息
- **THEN** 上一条回答的推荐追问按钮 MUST NOT 重新出现
- **AND** 错误提示与消息区状态按既有契约展示

#### Scenario: 历史会话恢复

- **WHEN** 用户切换/刷新/深链恢复一个包含建议的历史会话
- **THEN** 列表最后一条消息（assistant）展示其持久化的建议问题
- **AND** 旧会话（无该字段）正常恢复，不报错

#### Scenario: 内部步骤隐藏

- **WHEN** 当前回答的工作流包含「推荐问题生成」或「推荐问题生成兜底」节点
- **THEN** 客户可见步骤列表不展示这两个节点
- **AND** 步骤数量与历史恢复后的步骤明细口径一致
- **AND** 调用记录 `node_trace` 仍保留节点信息

#### Scenario: 窄屏布局

- **WHEN** 在 375px 宽度下展示建议按钮
- **THEN** 按钮换行或占满可用宽度，不溢出消息气泡
- **AND** 不遮挡、不挤压输入区与语音播报按钮
