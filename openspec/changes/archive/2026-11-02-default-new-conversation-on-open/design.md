## Context

`frontend/src/pages/chat/ChatPage.vue` 是目前唯一的会话入口组件，`/chat` 与 `/embed/chat` 共用。当前初始化链路：

1. `onMounted` 调用 `restoreCurrentConversation()`（约 L1105-L1121；embed 模式由 `restoreEmbedSession()` / `activateEmbedSession()` 在鉴权成功后调用同一函数）。
2. `restoreCurrentConversation()`（约 L741-L819）优先读 URL `query.conversation_id` 恢复；无效或未提供时调用 `getCurrentConversation(agentCode)` → `GET /api/v1/conversations/current`（`backend/app/api/v1/endpoints/conversations.py`），返回该用户在该 Agent 下最近一条有消息的 ACTIVE 会话（`backend/app/modules/conversation/service.py` `get_current_conversation`）。
3. 恢复/切换/首条消息后，`syncConversationUrl()`（约 L629-L637）把 `conversation_id` 写回 URL。
4. `send()`（约 L1362-L1495）按 `startNewConversation` 决定是否传 `start_new_conversation=true`；后端 `ensure_active_conversation`（`backend/app/modules/conversation/service.py` 约 L142-L190）在未传 `conversation_id` 且未标记新会话时，会回退到“最近 ACTIVE 会话”。

因此“打开即恢复上次会话”由前端主动请求 `/conversations/current` 触发，后端回退语义只是兼容兜底。本次改动落在前端入口语义，后端保持契约不变。

约束：不改错误文案与鉴权恢复流程；不改工作流展示、语音能力；不改后端 API；无数据库结构变更。

## Goals / Non-Goals

**Goals:**

- 无 `conversation_id` 的进入（`/chat`、`/embed/chat`、iframe 重新加载）一律展示新会话草稿，不请求 `/conversations/current`。
- URL 携带 `conversation_id`、点击侧栏历史会话、刷新当前会话时正常恢复。
- 失效会话（404）静默清除 URL 并进入新草稿，不弹“抱歉，出错了”，也不回退到其他历史会话。
- 新会话首条消息以 `start_new_conversation=true` 创建服务端会话，不产生空会话。
- embed 鉴权/换 token 后只“补恢复”，不覆盖用户已在进行中的本地对话。

**Non-Goals:**

- 不改后端 `ensure_active_conversation` 与 `GET /conversations/current` 契约。
- 不新增配置开关、按钮或会话管理 UI。
- 不处理线索跨会话连续性（已知影响，延后优化）。
- 不改既有 404/401 之外的错误文案与重定向行为。

## 行为矩阵

| 入口 | URL `conversation_id` | 行为 |
|---|---|---|
| 直接打开 `/chat`（菜单/书签/登录跳转） | 无 | 新草稿；`GET /conversations/current` 零请求；侧栏历史照常加载 |
| 直接打开 `/embed/chat` | 无 | 鉴权成功后新草稿；显示欢迎词 + 5 个引导问题；iframe 重开同样为新草稿 |
| 点击侧栏历史会话 | 有（切换后写入） | 恢复该会话，后续消息续用同一会话 |
| 打开 `?conversation_id=<id>` 深链 | 有 | 恢复该会话 |
| 刷新当前已打开会话 | 有 | 恢复该会话（保留“刷新恢复”验收） |
| 打开失效/已删除会话 ID | 有（404） | 清 URL + 新草稿，不弹错、不回退其他会话 |
| 点击 `+` 新对话 | 无（清除） | 新草稿 |
| 删除当前会话 | 无（清除） | 新草稿 |
| embed 鉴权过期后换 token | 视当前状态 | 本地已有消息不覆盖；无消息且 URL 有 ID 时补恢复 |

## Decisions

### D1. URL 是唯一的“显式续接”信号，默认入口不请求 `/current`

`onMounted` 改为调用新的 `initConversationFromRoute()`：先读 URL，无 `conversation_id` 时直接 `resetToNewDraft()`，**不发任何网络请求**；有 ID 时才并发拉取会话与消息。

- 备选 A：改后端 `/conversations/current` 永不返回会话 —— 拒绝。这是公开接口契约，删除/改语义需要单独 change，且会影响未来“继续上次会话”入口。
- 备选 B：加 `VITE_DEFAULT_NEW_CONVERSATION` 类开关 —— 拒绝。需求已由产品拍板，开关只会增加两套测试路径，反而扩大维护面。

### D2. 404 回退目标由“最近会话”改为“新会话草稿”

既有实现（change `2026-10-13-fix-conversation-restore-failure`）在 URL 会话 404 时回退加载当前会话。新决策下这会重新引入“打开旧会话”的行为，因此 404 统一走 `resetToNewDraft()`：清 URL、清消息、进入草稿。500/网络错误同样回退草稿（与既有“初始恢复失败回退空会话”一致），401 仍按现有分支清理登录态或触发 embed 重授权。

### D3. 发送标志用 `startNewConversation || !conversationId` 兜底

即使某条路径漏设 `startNewConversation`，只要本地没有 `conversationId`，`send()` 也必须携带 `start_new_conversation=true`；否则后端 `ensure_active_conversation` 会把消息接到该用户最近一次旧会话上，形成“UI 显示新会话、实际续写旧会话”的静默数据错误。这是本 change 最关键的一致性防线。

### D4. embed 恢复只“补恢复”，不覆盖本地对话

`restoreEmbedSession()` 鉴权成功后调用 `initConversationFromRoute(generation)`；`activateEmbedSession()` 在 exchange 成功后仅当 `messages.length === 0` 时调用。函数内部同样以 `messages.length > 0` 提前返回，双重保护“换 token 期间用户已发消息/已收到流”的场景。两者在鉴权成功后都继续调用 `refreshConversationList()`，历史列表不因默认新会话而缺失。

### D5. 会话重置收敛为单一函数

新增 `resetToNewDraft()`：递增 `conversationRestoreSeq`（让在途恢复失效）、重置 `startNewConversation=true`、`conversationId=null`、`conversationTitle=''`、`messages=[]`、`expandedSteps={}`、`restoringConversation=false`，并 `syncConversationUrl(null)`。`handleNewConversation()`、删除当前会话、`clearEmbedSession()` 复用该函数，避免四处重复的清理代码产生状态漂移。

### D6. 移除前端 `getCurrentConversation` 封装

`initConversationFromRoute()` 不再需要 `/current`，`frontend/src/api/conversations.ts` 中的 `getCurrentConversation()` 与 `ConversationWithMessages` 类型随之失去消费者，按“不留死代码”规则移除。后端端点保留并在 `docs/api.md` 标注“前端默认入口不再调用，保留兼容”。

### D7. 初始化伪代码（供实现对照）

```ts
function resetToNewDraft(): void {
  conversationRestoreSeq += 1
  startNewConversation.value = true
  conversationId.value = null
  conversationTitle.value = ''
  messages.value = []
  expandedSteps.value = {}
  restoringConversation.value = false
  syncConversationUrl(null)
}

async function initConversationFromRoute(authGeneration?: number): Promise<void> {
  if (messages.value.length > 0) return                 // 已有本地对话，不覆盖
  const requestedId = readRouteConversationId()          // string | null
  if (!requestedId) { resetToNewDraft(); return }        // 默认入口：零请求

  const requestSeq = ++conversationRestoreSeq
  const isStale = () => requestSeq !== conversationRestoreSeq
    || (authGeneration !== undefined && authGeneration !== embedAuthGeneration)
  restoringConversation.value = true
  try {
    // getConversation + getConversationMessages 并发；agent_code 不匹配视为失效
    // 成功：写 conversationId/title/messages，startNewConversation=false，syncConversationUrl(id)
  } catch (err) {
    if (isStale()) return
    // 401 非 embed：清理登录态 + 跳 /login；401 embed：请求新 token
    // 其余（404/500/网络）：resetToNewDraft()
  } finally {
    if (!isStale()) restoringConversation.value = false
  }
}
```

`send()`：`const shouldStartNewConversation = startNewConversation.value || !conversationId.value`。

## Risks / Trade-offs

- [“进入即新会话”与“刷新恢复”的边界可能被营销理解为“刷新也要新会话”] → 本设计按 B1：刷新保留当前会话（URL 即显式信号）。若产品后续要求严格语义，需另立 change 去掉 URL 同步与深链，不在本次提前实现。
- [迟到的恢复响应覆盖新草稿] → `conversationRestoreSeq` + `embedAuthGeneration` 双重代际校验，且 `messages` 非空直接跳过。
- [漏设 `start_new_conversation` 导致静默续写旧会话] → D3 的 `|| !conversationId` 兜底，并补首条消息专项测试。
- [既有测试大量依赖“挂载即恢复”] → 约 11 个用例需改写（见 tasks 第 3 节），必须逐条核对断言，不允许“测试改成不报错”而语义漂移。
- [embed 恢复期间引导按钮禁用态消失] → 默认入口不再有网络恢复，`restoringConversation` 仅在 URL 深链恢复时短暂为 true；引导问题在 loading/恢复期间仍禁用，行为由用例覆盖。
- [已知业务影响：线索跨会话断链] → `load_known_lead_state` 按 `conversation_id` 过滤 active leads，会话切分增多后 Dify 看不到上次线索状态；用户已明确延后优化，本 change 只记录不改。

## Migration Plan

- 无数据库迁移、无后端发布依赖，纯前端产物发布。
- 灰度/回滚：回退前端版本即恢复旧行为；后端对旧前端仍然兼容（`/current` 与 `ensure_active_conversation` 未改动），新旧前端可共存于同一后端。
- 部署后验证：`/chat` 无参数进入不触发 `/api/v1/conversations/current` 请求（浏览器 Network 面板）；带 `?conversation_id=` 的 URL 仍可恢复。

## Test Plan

- 前端单测（`frontend/src/pages/chat/ChatPage.test.ts`）：
  - 无 URL：不调用 `getCurrentConversation`，显示欢迎态；首条消息 `start_new_conversation=true`。
  - 有 URL：调用 `getConversation` + `getConversationMessages` 并恢复；404 → 清 URL、进入草稿、不请求 `/current`。
  - 删除当前会话 → 草稿 + 清 URL。
  - embed 首鉴权无消息 → 草稿并刷新历史列表；exchange 时已有消息 → 不覆盖。
  - 既有用例按新语义改写后全绿。
- 回归：`npm test`、`npm run build`；后端无改动，跑 `uv run pytest` / `uv run ruff check` 确认基线不漂移。
- 人工验收：1366×768 与 375×812 两个视口，覆盖 `/chat`、`/embed/chat`、历史点击、刷新、删除当前会话、iframe 重开。
