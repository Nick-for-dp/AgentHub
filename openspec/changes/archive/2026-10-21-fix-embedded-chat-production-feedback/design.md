## Context

四个问题分别落在 `ChatPage.vue` 的布局、流式状态、会话草稿和 embed 鉴权协调，以及 conversation repository/service/API 的会话可见性过滤。

当前实现：

- 侧栏仅在 `<768px` 变成抽屉；`ChatPage` 在 768–1179px 仍保留 260px 侧栏和最高 920px 主面板。
- `isWorkflowRunning()` 同时检查 `message.isStreaming` 和节点 `running/retry`；节点展示受 520/700ms 动画定时器控制，流已结束但定时器未完成时会继续判定 running。
- `handleNewConversation()` 调用 `POST /conversations` 立即落库，后端列表不筛选空会话。
- embed 初始化会同时触发旧 Cookie 的 `GET /embed/session`、父页面 token exchange 和会话恢复；exchange 会撤销同一 `external_user_id` 的旧 ACTIVE session，旧恢复请求可能因 401 弹出错误。

## Goals / Non-Goals

**Goals:**

- 约 1000–1100px 的 iframe 中聊天区完整占满可用宽度，无横向裁切或双滚动条。
- SSE 结束后工作流摘要立即与答案状态一致。
- 未发送消息的“新对话”不进入数据库和历史列表。
- embed 鉴权切换期间不显示由过期请求产生的错误。
- 保持 API Key 聊天、SSE 契约、消息内容与历史恢复能力不变。

**Non-Goals:**

- 不改变 Agent/RAG 回答逻辑或 Dify 调用。
- 不新增会话数据库字段或迁移。
- 不删除已存在的空会话数据；只从用户可见查询中排除。
- 不改变普通 `/chat` 在桌面宽度下的双栏布局。

## Decisions

### D1. embed 紧凑布局断点设为 1180px

embed 在 `window.innerWidth < 1180` 时采用紧凑布局：侧栏默认收起并以覆盖抽屉打开，聊天面板 `width: 100%`，`min-width: 0`，消息区禁止横向溢出；`>=1180px` 保留侧栏与主面板并排。

普通 `/chat` 继续使用现有 `<768px` 移动布局。JS 使用 `isCompactSidebar = isEmbedMode && windowWidth < 1180` 控制抽屉遮罩、自动收起和 resize 行为；CSS 用 embed 专属 media query 保证 768–1179px 与窄屏一致。

### D2. 工作流摘要以 SSE 流生命周期为准

`getWorkflowStatus()` 失败节点优先；否则只在 `message.isStreaming === true` 时返回 running，流结束后返回 finished。节点动画仍可继续完成，但不得继续驱动摘要标题。

消息增加内部失败标记/状态：发送流进入 catch（包括 SSE error、网络错误和最终请求失败）时标记该 assistant 消息失败；`getWorkflowStatus()` 按“失败标记或失败节点 > 流中 > 已完成”判定。这样流级错误不会被显示成“已完成”，同时不影响 401 自动恢复后替换消息的既有流程。

### D3. 新对话采用本地草稿，首次发送才建库

`handleNewConversation()` 只清空当前消息、会话 ID、展开状态和错误，不调用 `POST /conversations`，也不刷新历史列表。前端设置 `startNewConversation=true`。

首次发送时在前端 `ChatPayload` 中传 `start_new_conversation: true`。后端 `ChatRequest` 新增同名可选布尔字段，默认 `false`；为 `true` 时 `ensure_active_conversation()` 跳过“复用当前会话”，直接用第一条问题创建新会话。收到首个 `conversation_id` 后前端清除标志。

### D4. 空会话从当前会话和历史列表口径中排除

Repository 使用 `EXISTS conversation_message` 过滤：

- `get_latest_active_conversation()` 只返回至少一条消息的会话。
- `list_conversations()` 的 items 和 total 使用同一过滤条件后再分页。

已存在的空 `conversation` 行保留，不做数据迁移；用户和管理分析无需感知。`POST /conversations` 保留以兼容现有调用方，但新前端流程不再直接调用。

### D5. embed 鉴权采用代际序列，token exchange 优先

引入单调递增的 `embedAuthGeneration`。任何一次 session restore、token exchange 或 clear 都获取/推进 generation；异步恢复在每次等待后检查 generation，过期结果不得更新 UI。

父页面 token 到达时推进 generation，使旧 Cookie 的恢复结果失效。旧恢复请求若返回 401，只忽略，不设置 `errorMsg`；新 exchange 完成后用当前 generation 再执行一次当前会话恢复。

初始 `restoreCurrentConversation` 使用“best effort”语义：404 清 URL 回退、403/网络错误回退到空会话且不弹错误；最终有效会话仍无法恢复时保持可聊天空态。

### D6. 错误提示按核心对话能力分级

错误提示只服务于核心对话可用性，不再把辅助数据操作的技术失败直接暴露给客户：

| 场景 | 是否影响核心对话 | 用户提示 |
|---|---|---|
| 初次/刷新恢复当前会话失败，但页面可继续提问 | 否 | 不显示，回退空会话或保留当前状态 |
| 历史会话列表加载失败 | 否 | 不显示 |
| 切换历史会话失败，当前会话仍可用 | 否 | 不显示，保留当前会话 |
| 删除历史会话失败，当前会话仍可用 | 否 | 不显示，保留原列表项 |
| embed 401 后自动 token 重取/恢复成功 | 否 | 不显示 |
| 发送消息最终失败，用户无法获得回答 | 是 | 显示“抱歉，出错了”并保留既有鉴权恢复 |
| 403/503/网络错误导致当前问题无法完成 | 是 | 显示“抱歉，出错了” |
| 语音输入失败 | 是（语音输入） | 显示“抱歉，出错了” |
| 语音播报失败 | 是（语音播报） | 保持播报控件状态；不新增全局错误条，不阻断文字对话 |

401 不应在自动恢复过程中立即提示。embed 模式先请求新 token 并重试当前会话恢复；普通登录模式保持清理登录态并跳转。只有自动恢复最终失败、用户仍无法继续当前对话时，才显示统一错误。

非阻断错误允许保留内部状态/控制台诊断，但不得占用聊天页全局错误条。历史切换失败时，选中态和消息内容必须继续指向原会话，避免 UI 与数据错位。语音播报失败只更新播报能力自身状态，不升级为整页错误。

## Risks / Trade-offs

- [1180px 断点让部分宽屏也收起侧栏] -> 更优先保证 iframe 内容可读，用户可手动展开抽屉。
- [空会话仍占用数据库空间] -> 本次不做破坏性清理；后续可评估定期归档，避免上线脚本误删。
- [新增 ChatRequest 字段] -> 默认值保持旧语义，只有新前端显式开启；补 API/服务回归测试。
- [鉴权竞态难以稳定复现] -> 用可控 Promise 顺序覆盖“旧 restore 延迟返回 401、token exchange 已完成”的场景。
- [新增消息级失败态可能影响历史恢复] -> 新消息由前端显式标记；历史消息优先沿用后端 message status，只有明确 FAILED/INTERRUPTED 才显示失败，避免误伤正常历史。
- [静默辅助错误可能隐藏真实故障] -> 仅隐藏不阻断核心对话的恢复/历史错误；发送问题、语音输入/播报和最终鉴权失败仍显示错误，后端日志与审计不降级。
