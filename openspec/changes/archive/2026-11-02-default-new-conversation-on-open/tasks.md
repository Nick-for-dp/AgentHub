## 1. 决策与计划立项（阿基）

- [x] 1.1 `DECISIONS.md` 新增 ADR-023“对话页进入默认新会话，显式入口才恢复”，并在 ADR-006 追加“入口语义修正”附注。
- [x] 1.2 `PLAN.md` 新增 P12（对话页进入默认新会话），作为本 change 的计划来源。
- [x] 1.3 与用户确认本 proposal / design：刷新语义按 B1 执行（URL 带 `conversation_id` 时刷新仍恢复）。

## 2. 前端初始化改造（老K）

- [x] 2.1 `frontend/src/pages/chat/ChatPage.vue`：新增 `resetToNewDraft()`，收敛“递增 `conversationRestoreSeq`、`startNewConversation=true`、清 `conversationId/conversationTitle/messages/expandedSteps`、`restoringConversation=false`、`syncConversationUrl(null)`”的状态清理。
- [x] 2.2 `frontend/src/pages/chat/ChatPage.vue`：以 `initConversationFromRoute(authGeneration?)` 替换 `restoreCurrentConversation()`。无 URL `conversation_id` 时直接 `resetToNewDraft()` 且**不发请求**；有 ID 时并发 `getConversation` + `getConversationMessages` 恢复。
- [x] 2.3 `frontend/src/pages/chat/ChatPage.vue`：错误分支收敛——404/500/网络错误统一 `resetToNewDraft()`（清除失效 URL，不弹“抱歉，出错了”）；401 非 embed 保持清理登录态 + 跳 `/login`，401 embed 保持请求新 token；`agent_code` 不匹配按失效处理。
- [x] 2.4 `frontend/src/pages/chat/ChatPage.vue`：`send()` 的 `shouldStartNewConversation` 改为 `startNewConversation.value || !conversationId.value`，确保任何无会话路径都携带 `start_new_conversation=true`。
- [x] 2.5 `frontend/src/pages/chat/ChatPage.vue`：`handleNewConversation()`、`deleteConversationItem()` 删除当前会话分支、`clearEmbedSession()` 统一复用 `resetToNewDraft()`，删除重复清理代码。
- [x] 2.6 `frontend/src/pages/chat/ChatPage.vue`：`restoreEmbedSession()` 鉴权成功、`activateEmbedSession()` exchange 成功后改调 `initConversationFromRoute(generation)`；exchange 路径仅当 `messages.length === 0` 时恢复；两处均继续 `refreshConversationList()`；移除 `shouldRestoreSession` 旧判断。
- [x] 2.7 `frontend/src/pages/chat/ChatPage.vue`：`onMounted` 普通模式改为 `initConversationFromRoute()` + 登录态下 `refreshConversationList()`；embed 模式仍先 `restoreEmbedSession()`。
- [x] 2.8 `frontend/src/api/conversations.ts`：移除 `getCurrentConversation()` 与 `ConversationWithMessages` 类型；同步清理 `ChatPage.vue` 的 import。

## 3. 前端测试（老K）

- [x] 3.1 按新语义改写以下既有用例（默认入口不再自动恢复）：`disables guide questions while restoring the embed conversation`、`keeps a new conversation local until the first message is sent`、`silently falls back to an empty conversation when initial restore fails`、`keeps auxiliary history failures silent`、`ignores a stale restore 401 after a new embed exchange completes`、`replaces a pending embed restore with the exchange generation and restores history once`、`keeps restored workflow details collapsed until the summary is expanded`、`uses message and node failure before streaming and completion`、`falls back to the current conversation when the URL conversation is missing`、`enters the empty conversation state when no fallback conversation exists`。
- [x] 3.2 清理 `ChatPage.test.ts` 中 `getCurrentConversation` 的 mock 与断言，改为断言“默认入口零请求 `/conversations/current`”。
- [x] 3.3 新增用例：无参数打开 `/chat` 显示欢迎态且不请求 `/current`、首条消息携带 `start_new_conversation=true`。
- [x] 3.4 新增用例：无参数打开 `/embed/chat` 在鉴权成功后显示欢迎区、刷新历史列表且不恢复旧会话。
- [x] 3.5 新增用例：URL `?conversation_id=` 深链恢复成功；404 时清 URL、进入草稿、不请求 `/current`、不显示“抱歉，出错了”。
- [x] 3.6 新增用例：删除当前会话后清 URL 并进入草稿；embed exchange 时本地已有消息不被覆盖。
- [x] 3.7 `cd frontend && npm test` 全绿。

## 4. 质量门与验证（老K）

- [x] 4.1 `cd frontend && npm run build` 成功，产物可正常加载 `/chat` 与 `/embed/chat`。
- [x] 4.2 `cd backend && uv run pytest` 与 `uv run ruff check` 保持基线通过（本 change 无后端改动，防回归）。
- [x] 4.3 人工验收并记录：1366×768、375×812 视口；`/chat` 与 `/embed/chat` 的无参数进入、历史点击、刷新、删除当前会话、iframe 重开；浏览器 Network 面板确认默认进入不请求 `/api/v1/conversations/current`。记录见 `acceptance/report.md`，截图见 `acceptance/*.png`。

## 5. 文档同步与归档（阿基）

- [x] 5.1 `Archi.md`：§5.2 会话恢复描述、§7 产品会话规则、§10 验收第 5/6 条按新入口语义改写。
- [x] 5.2 `docs/api.md`：会话接口规则标注 `GET /conversations/current` 前端默认不再调用（保留兼容），补充“默认新会话、显式入口恢复”口径。
- [x] 5.3 `docs/frontend-design.md` §3.1：补充“进入默认新会话、URL/历史点击才恢复、刷新按 URL 恢复”。
- [x] 5.4 `CHANGELOG.md` 写入变更摘要与质量门结果。
- [x] 5.5 归档 change，delta 合并入 `openspec/specs/chat-experience/` 与 `openspec/specs/conversation-restore-resilience/`。
- [x] 5.6 关闭 `PLAN.md` P12。

## 6. 实施记录（老K，供阿基评审与归档引用）

实现范围：仅 `frontend/src/pages/chat/ChatPage.vue`、`frontend/src/pages/chat/ChatPage.test.ts`、`frontend/src/api/conversations.ts`；后端零改动（`git status` 可核对）。

质量门结果（本机 Windows，2026-11-02；复审修复后已复跑）：

- `cd frontend && npx vue-tsc --noEmit -p tsconfig.json`：通过。
- `cd frontend && npm test`：2 个测试文件、39 个用例全绿（ChatPage 38 个）。
- `cd frontend && npm run build`：成功；仅有既存的 chunk >500kB 体积告警。
- `cd backend && uv run ruff check`：`All checks passed!`。
- `cd backend && .venv\Scripts\python.exe -m pytest app/tests -q`：**285 passed**（517s）。本机 `uv run` 因 `.python-version` 指向未安装的 3.11.15 而不可用，改用项目 venv 直跑；`TEST_DATABASE_URL` 指向本机 MySQL 8.4 的 `agenthub_test`，与阿基独立复验结果一致。
- 人工验收（4.3）已完成，14/14 通过，记录见 `acceptance/report.md`、截图见 `acceptance/*.png`、可复跑脚本见 `acceptance/accept.mjs`。

与 design 的实现偏差（均为行为正确性所需，已由测试覆盖）：

1. `initConversationFromRoute` 的 `finally` 用 `requestSeq === conversationRestoreSeq`，而不是 design D7 伪代码的 `!isStale()`。若照抄，换 token 后旧代际恢复被丢弃时 `restoringConversation` 会永久保持 `true`，引导问题与 `+` 按钮一直禁用；新条件同时满足“新请求接管时不抢加载态”和“无人接管时也要停止加载”。
2. `activateEmbedSession` 把 `refreshConversationList()` 移出恢复分支：本地已有消息时跳过恢复，但仍刷新历史列表（design D4 要求两处都刷新）。
3. 深链恢复改为 `getConversation` + `getConversationMessages` 并发（design D7 允许），因此 404 时消息接口也会发出一次请求；测试断言相应改为“只请求一次会话详情、不回退其他会话”，不再断言消息接口零调用。
4. `resetToNewDraft()` 复用到 `clearEmbedSession()` 后，清空 embed session 时 `startNewConversation` 由 `false` 变为 `true`；因 `send()` 已有 `|| !conversationId` 兜底，行为等价且更符合“清空后从新会话开始”。

## 7. 复审修复记录（R-027 ~ R-031，老K）

按阿基给出的顺序修复：R-027 + R-028 同批（同一处恢复窗口），R-030 复用 R-027 的守卫，R-029 静默处理并同步 spec delta，R-031 只做 1/2/3 项。

| 编号 | 修改位置 | 修复内容 | 用例 |
|---|---|---|---|
| R-027 | `ChatPage.vue` `send()` 入口；发送按钮 `:disabled`；`initConversationFromRoute` await 之后 | 恢复窗口内禁止发送（回车与点击都被 `send()` 入口拦截，不只靠按钮 disabled）；`await` 之后、`agent_code` 校验之前增加 `messages.length > 0` 守卫 | `blocks sending while a deep-linked conversation is still restoring`、`keeps the conversation the user opened while a slow deep-link restore is pending` |
| R-028 | `initConversationFromRoute` `catch` 内（`isStale()` 之后） | 用户已接管时不重置、不弹错；仅当 URL 仍指向失效目标时才清 `conversation_id` | `keeps the conversation the user opened when a pending deep-link restore fails` |
| R-030 | 同 R-027 的 `await` 后守卫 | 复用守卫，**未**修改 `switchConversation`、未引入新代际（避免在途恢复 401 被吞而影响 R-029 的登录态处理） | `keeps the conversation the user opened while a slow deep-link restore is pending` |
| R-029 | `initConversationFromRoute` 非 embed 401 分支 | 删除 `errorMsg = USER_ERROR_MESSAGE`，保留 `clearSession()` + `push('/login')`；spec delta 新增 MODIFIED 需求“会话恢复 401 重定向” | `clears the session and redirects silently when restore is unauthorized` |
| R-031-1 | `resetToNewDraft()` | 同时递增 `switchRequestSeq`、清空 `switchingConversationId`，让在途历史切换失效 | `drops a pending history switch when the user starts a new conversation` |
| R-031-2 | `resetToNewDraft()` | 仅当 URL 存在 `conversation_id` 时才 `syncConversationUrl(null)`，默认进入不再触发多余导航；同步把测试路由 mock 改为真正应用 `replace({ query })`，否则 URL 守卫无法被覆盖 | `enters a new conversation draft on open without restoring the latest conversation`（改为断言 `replace` 未被调用） |
| R-031-3 | 本文档 §6 | 更正用例数字为 39（ChatPage 38） | — |
| R-031-4 | — | 保留观察：embed 登出时在途 SSE 未隔离（非本次引入） | — |

连带改动：因 R-027 禁止恢复期间发送，原 `ignores a stale restore 401 after a new embed exchange completes` 用例构造路径失效，改写为 `ignores a stale restore 401 after the embed renew generation takes over`——用 embed session 续期换 token 产生新代际，仍覆盖“旧代际 401 必须被丢弃”的同一竞态。

口径一致性补充：`specs/chat-experience/spec.md` 的 MODIFIED 需求“会话操作失败”原文写“恢复、切换或删除失败都弹统一文案”，与 R-029 的“恢复 401 静默”冲突；已把该需求收敛为“切换/删除失败弹统一文案，恢复失败（404/401）静默”，并补“恢复会话鉴权过期”场景，保证两份 delta 与代码口径一致。

## 8. 人工验收记录（tasks 4.3，老K）

完整记录与截图见 `acceptance/report.md`、`acceptance/report.json`、`acceptance/01..12-*.png`；可复跑脚本为 `acceptance/accept.mjs`，数据准备/清理为 `acceptance/seed_accept.py` / `acceptance/cleanup_accept.py`。

环境：Vite dev server（`127.0.0.1:3410`，`/api` 代理到 `127.0.0.1:8240`）+ uvicorn 后端 + 本机 MySQL 8.4（seed 账号张三 / `138****1234`）+ `devtools/embed-portal` 父页面 mock（`127.0.0.1:8300`）+ HeadlessChrome 156 通过 CDP 驱动。验收用一次性会话 A/B/C 已清理，数据库无残留。

结果：14/14 通过。

| # | 检查项 | 结果 |
|---|---|---|
| 1 | `/chat` 无参数进入为新会话、侧栏历史照常加载、零 `/conversations/current` | PASS |
| 2 | 375×812 无参数进入同样为新会话 | PASS |
| 3 | 点击侧栏历史会话恢复并同步 URL | PASS |
| 4 | 刷新已打开会话恢复同一会话 | PASS |
| 5 | `?conversation_id=` 深链恢复 | PASS |
| 6 | 删除当前会话后清 URL 并回到新会话 | PASS |
| 7 | 深链恢复未完成时点击发送/回车均不发请求（R-027） | PASS |
| 8 | 慢到恢复不覆盖用户点击的历史会话（R-030） | PASS |
| 9 | 恢复 500 晚到不清空已接管会话、不弹错（R-028） | PASS |
| 10 | `/embed/chat` 无参数进入为新会话 + 5 个引导问题 + 历史列表 | PASS |
| 11 | embed 375×812 视口仍为新会话 | PASS |
| 12 | 关闭后重开 iframe 仍为新会话 | PASS |
| 13 | 全流程 128 条请求中 `/conversations/current` 出现 0 次 | PASS |

第 7–9 项用 CDP `Fetch` 域拦住深链恢复的会话详情请求，精确复现“恢复窗口内用户操作”的竞态，而不是靠网络限速碰运气。
