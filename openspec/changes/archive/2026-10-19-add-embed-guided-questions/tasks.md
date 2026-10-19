## 1. 内容与交互

- [x] 1.0 前置输入：营销部门确认 5 条引导问题正式文案。
- [x] 1.1 新增 `frontend/src/pages/chat/embedWelcome.ts`：导出固定欢迎词、`EmbedGuideQuestion` 类型和以下 5 项引导问题：
  - `inventory`：我的库存有多少？
  - `pre-order`：我要预开单
  - `outbound-records`：我要查出库记录
  - `transfer-records`：我要查过户记录
  - `processing-tasks`：我要查加工任务单
- [x] 1.2 `frontend/src/pages/chat/ChatPage.vue`：仅 embed 空会话渲染指定欢迎词和 5 个引导问题；普通 `/chat` 保持“请提问”。
- [x] 1.3 引导问题使用语义化按钮，桌面三列、平板两列、移动端单列，并提供 hover/focus 状态。
- [x] 1.4 扩展发送函数以接受预设问题；点击引导项直接调用现有发送链路和 `streamChat`，不填充输入框。
- [x] 1.5 在 loading、会话恢复或不可聊天时禁止点击，防止重复请求和恢复期误触。
- [x] 1.6 输入框、发送/语音按钮、侧栏和普通 `/chat` 行为保持不变。

## 2. 测试与验证

- [x] 2.1 更新 `frontend/src/pages/chat/ChatPage.test.ts`：embed 空会话显示完整欢迎词和按顺序排列的恰好 5 个引导问题。
- [x] 2.2 验证普通 `/chat` 不显示欢迎词和引导问题。
- [x] 2.3 验证恢复期间引导项不可点击。
- [x] 2.4 验证点击引导问题只调用一次 `streamChat`，请求文本正确，随后显示用户消息并隐藏欢迎区。
- [x] 2.5 验证快速连续点击不会产生重复请求，失败时仍显示统一错误并保留鉴权恢复行为。
- [x] 2.6 `cd frontend && npm test` 全绿，`npm run build` 成功。
- [x] 2.7 浏览器验收 1024×768、768×1024、375×812：无溢出、遮挡、输入区跳动；可见文案和交互符合需求。
- [x] 2.8 用户已完成实际界面与问答验收；营销标准答案若后续提供，用于上线后内容复核，不作为本 change 阻塞。

## 3. 嵌入与归档

- [x] 3.1 使用 `devtools/embed-portal` 验证真实 iframe 接入、点击引导问题和收到 SSE 回答。
- [x] 3.2 阿基执行：评审实现与测试，更新 `docs/frontend-design.md`、`CHANGELOG.md` 和主规格并归档 change。
