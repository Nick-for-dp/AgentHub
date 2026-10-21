## 1. 嵌入布局自适应

- [x] 1.1 `ChatPage.vue` 增加 embed 紧凑布局判定：`window.innerWidth < 1180` 时侧栏默认收起，使用覆盖抽屉，resize 时同步状态。
- [x] 1.2 embed 在 768–1179px 使用全宽聊天面板；`.chat-panel` 可收缩且 `min-width: 0`，消息区和欢迎内容禁止横向溢出。
- [x] 1.3 保持普通 `/chat` 现有桌面双栏与 `<768px` 移动布局不变。
- [x] 1.4 测试/截图 1180、1024、900、768、375 宽度，确认侧栏、欢迎区、引导卡片、消息和 composer 无裁切/重叠。

## 2. 工作流结束状态

- [x] 2.1 调整 `isWorkflowRunning()`/`getWorkflowStatus()`：失败优先，running 只由 `message.isStreaming` 决定。
- [x] 2.2 保留现有节点动画与明细展开行为，节点定时器不得覆盖 SSE 结束后的已完成摘要。
- [x] 2.3 增加回归测试：流结束、答案已出现、步骤仍处于动画 running 时，摘要必须显示“已完成”；真实运行中仍显示“正在搜索”。
- [x] 2.4 为 assistant 消息增加内部失败状态，并在发送流 catch 中标记；`getWorkflowStatus()` 按“消息失败/节点失败 > 流中 > 已完成”判定。
- [x] 2.5 历史消息映射读取后端 message status：FAILED/INTERRUPTED 恢复为失败摘要，COMPLETED 恢复为完成摘要。
- [x] 2.6 增加测试：SSE 在已出现节点后报错，摘要显示“工作流执行失败”而非“已完成”；错误识别/恢复行为不变。

## 3. 新对话不产生空历史

- [x] 3.1 前端“新对话”改为本地清空并设置 `startNewConversation` 标志，不调用 `POST /conversations`、不立即刷新列表。
- [x] 3.2 前端 `ChatPayload`/发送流程在标志为 true 时传 `start_new_conversation: true`，收到 `conversation_id` 后清除标志。
- [x] 3.3 后端 `ChatRequest` 新增默认 false 的 `start_new_conversation`；为 true 时创建新会话而不是复用当前会话。
- [x] 3.4 ConversationRepository 的当前会话与历史列表只返回至少一条 `conversation_message` 的会话，items/total/分页口径一致。
- [x] 3.5 后端测试：新会话首次发送只创建一条会话；无消息会话不出现在 current/list；已有正常会话仍可恢复；默认旧请求语义不变。
- [x] 3.6 前端测试：连续点击新对话不产生网络创建请求；首问发送携带标志；新会话在收到 conversation_id 后进入历史。

## 4. Embed 鉴权恢复稳定性

- [x] 4.1 `ChatPage.vue` 引入 embed auth generation；session restore、exchange、clear 与当前会话恢复使用同一代际校验。
- [x] 4.2 token exchange 推进 generation 后，旧 Cookie 恢复返回的 401/迟到结果必须被忽略，不得设置“抱歉，出错了”。
- [x] 4.3 token exchange 成功后只执行一次有效的当前会话恢复和列表刷新；失败仍走现有 `AGENTHUB_AUTH_REQUIRED` 与统一错误流程。
- [x] 4.4 初始当前会话恢复失败时安全回退到空会话；404 清理 URL，403/500/网络错误不弹用户可见错误。
- [x] 4.5 实现错误提示分级：历史列表刷新、切换/删除会话、初始恢复失败等不影响当前提问/回答的操作失败时不设置全局 `errorMsg`，并保留当前可用会话状态。
- [x] 4.6 embed 401 自动重取 token 期间不显示“抱歉，出错了”；自动恢复成功后继续当前对话，最终恢复失败时才提示。
- [x] 4.7 保持核心错误提示：发送问题最终失败、403/503/网络阻断和语音输入失败仍显示“抱歉，出错了”；语音播报失败不新增全局错误条，不得阻断文字问答。
- [x] 4.8 前端并发测试：旧 restore 延迟返回 401 时，新 exchange 已完成并恢复会话，页面无错误提示；最终无效鉴权仍能请求新 token。
- [x] 4.9 前端错误分级测试：恢复/切换/删除失败无全局错误且当前会话仍可发送；自动重鉴权成功无错误；核心发送或语音失败仍显示统一错误。

## 5. 验证与收尾

- [x] 5.1 前端 `npm test` 全绿、`npm run build` 成功。
- [x] 5.2 后端 `uv run pytest` 全绿、`uv run ruff check` 无错；无 Alembic 迁移。
- [x] 5.3 使用 `devtools/embed-portal` 在约 1050px iframe 中验证真实登录、历史会话打开、新对话、发送问答和刷新恢复。
- [x] 5.4 阿基执行：评审实现与测试，更新 `docs/frontend-design.md`、`CHANGELOG.md`、`PLAN.md`（如需跟踪数据清理）和主规格后归档 change。
