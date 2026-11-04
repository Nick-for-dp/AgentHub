# 7.3 人工验收记录（推荐追问，真实 Dify 链路）

- 执行时间：2026-11-03T03:03:23.481Z → 2026-11-03T03:04:04.616Z（UTC）
- 前端：http://127.0.0.1:3410（Vite dev server，/api 代理到 127.0.0.1:8240）
- 后端：uvicorn + 本地 MySQL 8.4；Dify：http://localhost/v1（app 智能助手小易，advanced-chat）
- 浏览器：HeadlessChrome 156 + CDP 驱动

| # | 检查项 | 结果 | 证据 |
|---|---|---|---|
| 0 | 登录外部客户账号 | PASS | POST /auth/login -> 200 |
| 1 | 业务问答回答下方展示推荐追问 | PASS | {"count":3,"texts":["金华仓库能提供哪些加工服务？","货物进出库需要办理什么手续？","仓储和运输可以一起安排吗？"]} |
| 2 | 工作流步骤不展示推荐问题节点 | PASS | {"steps":["模板转换","意图识别与提问润色","线索抽取与归因","检索知识库","解析知识库返回结果","汇总知识库信息","追问判断器","回复内容聚合","收尾编排","输出聚合节点"]} |
| 3 | 点击推荐追问直接发送且旧按钮立即消失 | PASS | {"previousButtons":3,"question":"金华仓库能提供哪些加工服务？","newButtons":3} |
| 4 | 刷新后历史会话仍展示推荐追问 | PASS | {"count":3,"href":"/chat?conversation_id=01a19f5c-9a77-7e99-9cdb-3f51d3ab7726"} |
| 5 | fallback 路由静态建议同样展示 | PASS | {"texts":["你们主要提供哪些物流服务？","仓储服务怎么合作？","运输服务覆盖哪些区域？"]} |
| 6 | 375×812 视口按钮不溢出 | PASS | {"viewport":375,"scrollWidth":375,"buttonWidth":289,"suggestionsWidth":289,"messageWidth":323} |

截图：01-suggested-questions-1366x768.png、02-workflow-steps-1366x768.png、03-second-round-suggestions.png、04-history-restored-suggestions.png、05-fallback-suggestions.png、06-suggested-questions-375x812.png

失败项：0

## 2026-11-04 用户补充验收

- 用户按 `manual-test-checklist.md` 完成 `query_link` / `lead_ack` 两类路由、建议节点故障注入及 1366×768 / 375×812 视口检查，确认未发现功能性问题。
- 本次为用户本地验收，未新增截图；`business_qa` / `fallback` 的既有证据见上表。