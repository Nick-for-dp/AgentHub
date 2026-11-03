## Why

营销部反馈：外部客户通过官网入口或菜单进入 AI 对话页时，页面直接恢复上一次会话（当前实现为 `GET /api/v1/conversations/current` 返回最近一条有消息的 ACTIVE 会话），与“每次咨询从新问题开始”的客户预期不符；客户容易误以为页面卡在旧对话，或沿着旧上下文继续提问。

产品决策（用户 2026-11-02）：对话页默认进入新会话，历史会话只能从侧栏或显式 URL 进入；该决策优先于 `Archi.md` §10 第 5 条“用户显式点击 `+` 才创建新会话”的旧表述，决策记录见 `DECISIONS.md` ADR-023（并修正 ADR-006 的入口语义）。

## What Changes

- 聊天页初始化语义：URL 不带 `conversation_id` 时直接进入新会话草稿，不再调用 `GET /api/v1/conversations/current` 自动恢复最近会话。
- 保留显式恢复入口：点击侧栏历史会话、打开带 `?conversation_id=` 的 URL、刷新当前已打开的会话时，仍恢复目标会话。
- 恢复失效会话（404）的回退目标由“最近会话”改为“新会话草稿”，同时清除失效 URL 参数。
- 新会话草稿仍只在首条消息发送时通过 `start_new_conversation=true` 创建服务端会话，不产生空会话记录。
- 发送判定改为 `startNewConversation || !conversationId`，防止任何“无会话但未标记”的路径被后端兼容回退续接到旧会话。
- embed 首次鉴权、token 换发只做“补恢复”：本地已有消息时不覆盖当前对话，鉴权成功后仍刷新历史列表。
- 后端无功能改动；`GET /conversations/current` 端点保留（兼容既有调用方与未来“继续上次会话”入口），仅在文档标注前端默认不再调用。
- 补前端测试，更新 `Archi.md`、`docs/api.md`、`docs/frontend-design.md` 的事实表述。

## Capabilities

### New Capabilities

- （无。本 change 只修改既有对话页能力，不新增独立能力。）

### Modified Capabilities

- `chat-experience`: 新增“对话页进入默认新会话”需求；修改“会话操作失败”中失效会话的回退目标；扩展“空会话不出现在历史列表”到页面进入场景。
- `conversation-restore-resilience`: 修改“会话恢复对失效会话 ID 容错回退”——404 不再回退“当前会话”，改为清除 URL 并进入新会话草稿。

## Impact

- `frontend/src/pages/chat/ChatPage.vue`（初始化、embed 恢复、发送标志、会话重置）、`frontend/src/pages/chat/ChatPage.test.ts`（约 11 个既有用例需按新语义改写）、`frontend/src/api/conversations.ts`（移除前端不再使用的 `getCurrentConversation` 封装与 `ConversationWithMessages` 类型）。
- 文档：`DECISIONS.md`（ADR-006 附注、ADR-023）、`PLAN.md`（P12）、`Archi.md`（§5.2 / §7 / §10）、`docs/api.md`（会话接口规则）、`docs/frontend-design.md`（§3.1 对话页规则）。
- 无数据库结构变更、无 Alembic migration、无 SSE 事件变更、无后端 API 变更。
- 不涉及 Dify 调用边界、权限默认拒绝、调用记录、embed token 安全边界。

## Non-goals

- 不改变后端 `ensure_active_conversation` 的兼容回退语义（无 `conversation_id` 且未显式传 `start_new_conversation` 时仍取最近 ACTIVE 会话），避免破坏旧客户端与既有 API 契约。
- 不删除或改造 `GET /api/v1/conversations/current` 端点（属 API 契约变更，需另立 change 评估）。
- 不新增“继续上次会话”按钮、会话置顶、默认会话开关等 UI 或配置项。
- 不治理会话切分带来的线索跨会话连续性（`load_known_lead_state` 仍按 `conversation_id` 过滤 active leads）。用户 2026-11-02 明确该项延后优化，不在本 change 范围。
- 不改聊天页错误文案、工作流展示、语音能力、embed 鉴权与 token 续期流程。
- 不改变“刷新当前会话可恢复”与“空会话不进入历史列表”的既有验收。
