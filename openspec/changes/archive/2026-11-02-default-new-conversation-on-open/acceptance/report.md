# 4.3 人工验收记录（对话页进入默认新会话）

- 执行时间：2026-11-02T08:38:39.072Z（UTC）→ 2026-11-02T08:38:50.643Z（UTC）
- 前端地址：http://127.0.0.1:3410（Vite dev server，/api 代理到 127.0.0.1:8240）
- 后端：http://127.0.0.1:8240（uvicorn + 本地 MySQL 8.4，数据为 seed 账号 张三 / 138****1234）
- 浏览器：HeadlessChrome 156.0.8078.74，CDP 驱动（Node 24，无第三方依赖）
- 一次性会话：A=`22592817-1db0-4107-a551-72e0a84db7e9`、B=`59c11ea9-fa1b-4a89-81f8-c09af7677b00`、C=`3068cc7a-4de9-4adc-97ec-63c508d8b4ef`（验收后已清理）
- 复现命令：`node accept.mjs`；需提供 `ACCEPT_PHONE/ACCEPT_PASSWORD/ACCEPT_CONV_A/ACCEPT_CONV_B/ACCEPT_CONV_C/ACCEPT_BASE/ACCEPT_PORTAL`
- 数据准备：`seed_accept.py` / `cleanup_accept.py` 的数据库连接从 `ACCEPT_DB_*` 环境变量读取，仓库内不保存凭据

| # | 检查项 | 结果 | 证据 |
|---|---|---|---|
| 0 | 登录外部客户账号 | PASS | POST /auth/login -> 200 |
| 1 | /chat 无参数进入显示新会话且不请求 /conversations/current | PASS | {"href":"/chat","sidebarItems":6,"currentRequests":0} |
| 2 | 375×812 无参数进入同样为新会话 | PASS | {"href":"/chat","sidebarItems":6} |
| 3 | 点击侧栏历史会话恢复并同步 URL | PASS | {"href":"/chat?conversation_id=3068cc7a-4de9-4adc-97ec-63c508d8b4ef","messages":2} |
| 4 | 刷新已打开会话仍恢复同一会话 | PASS | {"href":"/chat?conversation_id=3068cc7a-4de9-4adc-97ec-63c508d8b4ef","messages":2} |
| 5 | ?conversation_id= 深链恢复目标会话 | PASS | {"href":"/chat?conversation_id=22592817-1db0-4107-a551-72e0a84db7e9"} |
| 6 | 删除当前会话后清 URL 并回到新会话 | PASS | {"href":"/chat"} |
| 7 | 深链恢复未完成时发送被拦截（R-027） | PASS | {"sendButtonDisabled":true,"chatPosts":0} |
| 8 | 慢到恢复不覆盖用户点击的历史会话（R-030） | PASS | {"href":"/chat?conversation_id=59c11ea9-fa1b-4a89-81f8-c09af7677b00","active":"验收临时会话-B11月3日"} |
| 9 | 恢复 500 晚到不清空用户已接管的会话（R-028） | PASS | {"messages":2,"errorBar":0} |
| 10 | /embed/chat 无参数进入为新会话并加载历史列表 | PASS | {"guides":5,"messages":0,"iframeHref":"/embed/chat?agent=qa"} |
| 11 | embed 375×812 视口仍为新会话 | PASS | {"guides":5} |
| 12 | 关闭后重开 iframe 仍进入新会话 | PASS | {"messages":0,"iframeHref":"/embed/chat?agent=qa"} |
| 13 | 全流程未请求 /conversations/current | PASS | 0 requests / 128 total |

关键证据说明：

- 第 7 项：用 CDP Fetch 域拦住深链恢复的会话详情请求，恢复窗口内点击发送按钮（按钮已 disabled）并额外派发 Enter 键，网络日志中 `POST /api/v1/chat/*` 为 0；放行请求后会话 A 正常恢复，输入框内容仍在（未被发送）。
- 第 8 项：同样拦住 A 的恢复请求，期间点击侧栏历史会话 B；放行后界面与 URL 均停留在 B，未出现 A 的内容。
- 第 9 项：拦住 A 的恢复请求，期间点击 B，再以 500 结束 A 的请求；页面保留 B 的 2 条消息、无 `.error-bar`、未回退到“请提问”。
- 第 8、9 项界面状态相同，两张截图内容一致；第 9 项以 `report.json` 中 `messages=2 / errorBar=0` 的证据为准。
- 第 13 项：整个验收过程共 128 条网络请求，`/conversations/current` 出现 0 次。

截图：01-chat-default-1366x768.png、02-chat-default-375x812.png、03-chat-history-restored.png、04-chat-refresh-restored.png、05-chat-deeplink-restored.png、06-chat-after-delete.png、07-chat-slow-restore-send-blocked.png、08-chat-slow-restore-history-click.png、09-chat-failed-restore-keeps-conversation.png、10-embed-default-1366x768.png、11-embed-default-375x812.png、12-embed-reopen-default.png

失败项：0