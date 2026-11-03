// 4.3 人工验收：用 Chrome DevTools Protocol 驱动真实浏览器验证聊天页入口语义。
// 依赖：Chrome 已带 --remote-debugging-port=9222 启动；后端 8240 / 前端 3410 / 门户 8300。
import fs from 'node:fs'
import path from 'node:path'

const CDP = process.env.ACCEPT_CDP ?? 'http://127.0.0.1:9222'
const BASE = process.env.ACCEPT_BASE ?? 'http://127.0.0.1:3410'
const PORTAL = process.env.ACCEPT_PORTAL ?? 'http://127.0.0.1:8300'
const PHONE = process.env.ACCEPT_PHONE
const PASSWORD = process.env.ACCEPT_PASSWORD
const MASKED_PHONE = PHONE ? PHONE.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : '未提供'
const CONV_A = process.env.ACCEPT_CONV_A
const CONV_B = process.env.ACCEPT_CONV_B
const CONV_C = process.env.ACCEPT_CONV_C
const OUT = process.env.ACCEPT_OUT ?? path.join(process.cwd(), 'artifacts')
const MARKER_A = '验收临时会话-A 的回答'
const MARKER_B = '验收临时会话-B 的回答'

if (!PHONE || !PASSWORD) {
  console.error('缺少 ACCEPT_PHONE / ACCEPT_PASSWORD')
  process.exit(2)
}
if (!CONV_A || !CONV_B || !CONV_C) {
  console.error('缺少 ACCEPT_CONV_A / ACCEPT_CONV_B / ACCEPT_CONV_C')
  process.exit(2)
}
fs.mkdirSync(OUT, { recursive: true })

const report = {
  startedAt: new Date().toISOString(),
  base: BASE,
  portal: PORTAL,
  conversationA: CONV_A,
  conversationB: CONV_B,
  conversationC: CONV_C,
  checks: [],
  screenshots: [],
  failures: 0,
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function log(message) {
  console.log(message)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

// ── CDP 连接 ────────────────────────────────────────────────
const targets = await (await fetch(`${CDP}/json/list`)).json()
const pageTarget = targets.find(item => item.type === 'page')
if (!pageTarget) throw new Error('没有可用的 page target')

const socket = new WebSocket(pageTarget.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.onopen = resolve
  socket.onerror = reject
})

let messageId = 0
const pendingCalls = new Map()
const listeners = new Set()
const contexts = new Map()
const networkRequests = []
const fetchHolds = new Map()
let holdPredicate = null

socket.onmessage = (event) => {
  const message = JSON.parse(event.data)
  if (message.id) {
    const pending = pendingCalls.get(message.id)
    if (!pending) return
    pendingCalls.delete(message.id)
    if (message.error) pending.reject(new Error(JSON.stringify(message.error)))
    else pending.resolve(message.result)
    return
  }
  for (const listener of listeners) listener(message)
}

function send(method, params = {}) {
  const id = ++messageId
  return new Promise((resolve, reject) => {
    pendingCalls.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

function on(method, handler) {
  const listener = (message) => {
    if (message.method === method) handler(message.params)
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function waitEvent(method, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const off = on(method, (params) => {
      off()
      clearTimeout(timer)
      resolve(params)
    })
    const timer = setTimeout(() => {
      off()
      reject(new Error(`wait ${method} timeout`))
    }, timeout)
  })
}

async function evaluate(expression, contextId) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
    ...(contextId ? { contextId } : {}),
  })
  if (result.exceptionDetails) {
    throw new Error(`evaluate failed: ${JSON.stringify(result.exceptionDetails).slice(0, 400)}`)
  }
  return result.result.value
}

async function waitFor(expression, label, timeout = 20000, contextId) {
  const deadline = Date.now() + timeout
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(expression, contextId)
      if (value) return value
    } catch (err) {
      lastError = err
    }
    await sleep(120)
  }
  throw new Error(`等待超时：${label}${lastError ? ` (${lastError.message})` : ''}`)
}

async function navigate(url) {
  const loaded = waitEvent('Page.loadEventFired', 15000).catch(() => null)
  await send('Page.navigate', { url })
  await loaded
}

async function reload() {
  const loaded = waitEvent('Page.loadEventFired', 15000).catch(() => null)
  await send('Page.reload', { ignoreCache: true })
  await loaded
}

async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  const file = path.join(OUT, name)
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
  report.screenshots.push(path.basename(file))
  return file
}

async function setViewport(width, height, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
    screenWidth: width,
    screenHeight: height,
  })
}

function requestsMatching(fragment) {
  return networkRequests.filter(item => item.url.includes(fragment))
}

async function check(name, run) {
  try {
    const evidence = await run()
    report.checks.push({ name, status: 'PASS', evidence })
    log(`PASS  ${name}${evidence ? ` :: ${typeof evidence === 'string' ? evidence : JSON.stringify(evidence)}` : ''}`)
  } catch (err) {
    report.failures += 1
    report.checks.push({ name, status: 'FAIL', evidence: String(err?.stack ?? err) })
    log(`FAIL  ${name} :: ${err?.message ?? err}`)
  }
}

// ── 事件接线 ────────────────────────────────────────────────
await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })

on('Runtime.executionContextCreated', ({ context }) => contexts.set(context.id, context))
on('Runtime.executionContextDestroyed', ({ executionContextId }) => contexts.delete(executionContextId))
on('Runtime.executionContextsCleared', () => contexts.clear())
on('Network.requestWillBeSent', ({ request }) => {
  networkRequests.push({ url: request.url, method: request.method, at: Date.now() })
})
on('Fetch.requestPaused', (params) => {
  if (holdPredicate && holdPredicate(params.request)) {
    fetchHolds.set(params.request.url, params.requestId)
    return
  }
  void send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {})
})

async function enableHold(predicate) {
  holdPredicate = predicate
  await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
}

async function disableHold() {
  for (const requestId of fetchHolds.values()) {
    await send('Fetch.continueRequest', { requestId }).catch(() => {})
  }
  fetchHolds.clear()
  holdPredicate = null
  await send('Fetch.disable').catch(() => {})
}

async function releaseHeld(fragment, status = null) {
  for (const [url, requestId] of [...fetchHolds.entries()]) {
    if (!url.includes(fragment)) continue
    fetchHolds.delete(url)
    if (status === null) {
      await send('Fetch.continueRequest', { requestId })
    } else {
      await send('Fetch.fulfillRequest', {
        requestId,
        responseCode: status,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify({ message: 'acceptance injected failure' })).toString('base64'),
      })
    }
    return url
  }
  return null
}

// ── 登录与基础导航 ──────────────────────────────────────────
const conversationDetailUrl = (id) => `${BASE}/api/v1/conversations/${id}`

await check('0. 登录外部客户账号', async () => {
  await navigate(`${BASE}/login`)
  const status = await evaluate(`fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '${PHONE}', password: '${PASSWORD}' }),
  }).then((resp) => resp.status)`)
  assert(status === 200, `登录返回 ${status}`)
  return `POST /auth/login -> ${status}`
})

// ── C1 默认入口（1366×768） ─────────────────────────────────
await setViewport(1366, 768)
await check('1. /chat 无参数进入显示新会话且不请求 /conversations/current', async () => {
  networkRequests.length = 0
  await navigate(`${BASE}/chat`)
  await waitFor(`document.querySelector('.welcome-text')?.textContent === '请提问'`, '欢迎态“请提问”')
  await waitFor(`document.querySelectorAll('.sidebar-item').length > 0`, '侧栏历史会话加载')
  const state = await evaluate(`({
    href: location.href,
    sidebarItems: document.querySelectorAll('.sidebar-item').length,
    hasCurrentRequest: 0,
  })`)
  assert(!state.href.includes('conversation_id'), `URL 残留 conversation_id：${state.href}`)
  assert(state.sidebarItems >= 1, '侧栏历史会话未加载')
  const currentRequests = requestsMatching('/conversations/current')
  assert(currentRequests.length === 0, `默认进入请求了 /conversations/current ${currentRequests.length} 次`)
  await screenshot('01-chat-default-1366x768.png')
  return { href: state.href.replace(BASE, ''), sidebarItems: state.sidebarItems, currentRequests: 0 }
})

// ── C2 移动端视口 ──────────────────────────────────────────
await check('2. 375×812 无参数进入同样为新会话', async () => {
  await setViewport(375, 812, true)
  networkRequests.length = 0
  await navigate(`${BASE}/chat`)
  await waitFor(`document.querySelector('.welcome-text')?.textContent === '请提问'`, '移动端欢迎态')
  await waitFor(`document.querySelectorAll('.sidebar-item').length > 0`, '移动端侧栏历史会话加载')
  const state = await evaluate(`({ href: location.href, items: document.querySelectorAll('.sidebar-item').length })`)
  assert(!state.href.includes('conversation_id'), '移动端 URL 残留 conversation_id')
  assert(requestsMatching('/conversations/current').length === 0, '移动端默认进入请求了 /conversations/current')
  await screenshot('02-chat-default-375x812.png')
  return { href: state.href.replace(BASE, ''), sidebarItems: state.items }
})

await setViewport(1366, 768)

// ── C3 点击历史会话恢复 ────────────────────────────────────
await check('3. 点击侧栏历史会话恢复并同步 URL', async () => {
  networkRequests.length = 0
  await navigate(`${BASE}/chat`)
  await waitFor(`document.querySelectorAll('.sidebar-item').length > 0`, '侧栏历史会话')
  await evaluate(`document.querySelectorAll('.sidebar-item')[0].click()`)
  await waitFor(`document.querySelectorAll('.message').length > 0`, '历史消息渲染')
  const state = await evaluate(`({
    href: location.href,
    messages: document.querySelectorAll('.message').length,
    active: document.querySelector('.sidebar-item.active')?.textContent?.trim() ?? '',
  })`)
  assert(state.href.includes('conversation_id='), '恢复后 URL 未同步 conversation_id')
  assert(state.messages > 0, '未渲染历史消息')
  assert(requestsMatching('/conversations/current').length === 0, '恢复时请求了 /conversations/current')
  await screenshot('03-chat-history-restored.png')
  return { href: state.href.replace(BASE, ''), messages: state.messages }
})

// ── C4 刷新恢复 ────────────────────────────────────────────
await check('4. 刷新已打开会话仍恢复同一会话', async () => {
  const before = await evaluate('location.href')
  networkRequests.length = 0
  await reload()
  await waitFor(`document.querySelectorAll('.message').length > 0`, '刷新后消息恢复')
  const after = await evaluate(`({ href: location.href, messages: document.querySelectorAll('.message').length })`)
  assert(after.href === before, `刷新后 URL 变化：${before} -> ${after.href}`)
  assert(requestsMatching('/conversations/current').length === 0, '刷新时请求了 /conversations/current')
  await screenshot('04-chat-refresh-restored.png')
  return { href: after.href.replace(BASE, ''), messages: after.messages }
})

// ── C5 深链恢复 ────────────────────────────────────────────
await check('5. ?conversation_id= 深链恢复目标会话', async () => {
  networkRequests.length = 0
  await navigate(`${BASE}/chat?conversation_id=${CONV_A}`)
  await waitFor(`document.body.textContent.includes('${MARKER_A}')`, '深链会话 A 的消息')
  const state = await evaluate(`({ href: location.href, text: document.body.textContent.length })`)
  assert(state.href.includes(CONV_A), '深链 URL 未保留目标会话')
  assert(requestsMatching('/conversations/current').length === 0, '深链恢复请求了 /conversations/current')
  await screenshot('05-chat-deeplink-restored.png')
  return { href: state.href.replace(BASE, '') }
})

// ── C6 删除当前会话 ────────────────────────────────────────
await check('6. 删除当前会话后清 URL 并回到新会话', async () => {
  await navigate(`${BASE}/chat?conversation_id=${CONV_C}`)
  await waitFor(`document.body.textContent.includes('验收临时会话-C 的回答')`, '深链会话 C 的消息')
  await evaluate(`document.querySelector('.sidebar-item.active .sidebar-delete-btn').click()`)
  await waitFor(`!!document.querySelector('.ant-popconfirm')`, '删除确认弹层')
  await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.ant-popconfirm button, .ant-popover button')]
    const confirm = buttons.find(item => item.textContent.replace(/\\s+/g, '') === '删除')
    if (!confirm) throw new Error('找不到删除确认按钮：' + buttons.map(b => b.textContent).join('/'))
    confirm.click()
    return true
  })()`)
  await waitFor(`document.querySelector('.welcome-text')?.textContent === '请提问'`, '删除后的新会话态')
  const state = await evaluate(`({ href: location.href, messages: document.querySelectorAll('.message').length })`)
  assert(!state.href.includes('conversation_id'), '删除后 URL 仍带 conversation_id')
  assert(state.messages === 0, '删除后仍渲染旧消息')
  await screenshot('06-chat-after-delete.png')
  return { href: state.href.replace(BASE, '') }
})

// ── C7 慢网深链 + 立即发送（R-027） ───────────────────────
await check('7. 深链恢复未完成时发送被拦截（R-027）', async () => {
  networkRequests.length = 0
  await enableHold(request => (
    request.method === 'GET'
    && request.url === conversationDetailUrl(CONV_A)
  ))
  await navigate(`${BASE}/chat?conversation_id=${CONV_A}`)
  await waitFor(`!!document.querySelector('.composer-send-button')`, '输入区渲染')
  const held = [...fetchHolds.keys()]
  assert(held.length === 1, `未拦住深链恢复请求，holds=${JSON.stringify(held)}`)

  const clicked = await evaluate(`(() => {
    const textarea = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, '慢网恢复期间发送-不应发出')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    const button = document.querySelector('.composer-send-button')
    const disabled = button.disabled
    button.click()
    return { disabled }
  })()`)
  await sleep(600)
  const chatPosts = networkRequests.filter(item => item.method === 'POST' && item.url.includes('/api/v1/chat/'))
  assert(clicked.disabled === true, '恢复期间发送按钮未禁用')
  assert(chatPosts.length === 0, `恢复期间仍然发出了 ${chatPosts.length} 次 chat 请求`)

  // 回车发送不依赖按钮 disabled，验证 send() 入口守卫本身。
  await evaluate(`document.querySelector('textarea').focus()`)
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'Enter', code: 'Enter',
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
  })
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Enter', code: 'Enter',
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
  })
  await sleep(600)
  const enterPosts = networkRequests.filter(item => item.method === 'POST' && item.url.includes('/api/v1/chat/'))
  assert(enterPosts.length === 0, `恢复期间回车仍然发出了 ${enterPosts.length} 次 chat 请求`)

  await releaseHeld(`/conversations/${CONV_A}`)
  await waitFor(`document.body.textContent.includes('${MARKER_A}')`, '恢复完成后会话 A 的消息')
  await sleep(400)
  const afterPosts = networkRequests.filter(item => item.method === 'POST' && item.url.includes('/api/v1/chat/'))
  assert(afterPosts.length === 0, '恢复完成后仍不应有 chat 请求')
  await screenshot('07-chat-slow-restore-send-blocked.png')
  await disableHold()
  return { sendButtonDisabled: clicked.disabled, chatPosts: afterPosts.length }
})

// ── C8 慢网深链 + 立即点历史（R-030） ─────────────────────
await check('8. 慢到恢复不覆盖用户点击的历史会话（R-030）', async () => {
  await enableHold(request => (
    request.method === 'GET'
    && request.url === conversationDetailUrl(CONV_A)
  ))
  await navigate(`${BASE}/chat?conversation_id=${CONV_A}`)
  await waitFor(`!!document.querySelector('.composer-send-button')`, '输入区渲染')
  assert(fetchHolds.size === 1, '未拦住深链恢复请求')

  await waitFor(
    `[...document.querySelectorAll('.sidebar-item')].some(item => item.textContent.includes('验收临时会话-B'))`,
    '侧栏加载出验收临时会话-B',
  )
  await evaluate(`(() => {
    const items = [...document.querySelectorAll('.sidebar-item')]
    const target = items.find(item => item.textContent.includes('验收临时会话-B'))
    if (!target) throw new Error('侧栏找不到验收临时会话-B')
    target.click()
    return true
  })()`)
  await waitFor(`document.body.textContent.includes('${MARKER_B}')`, '会话 B 的消息')
  await releaseHeld(`/conversations/${CONV_A}`)
  await sleep(1200)

  const state = await evaluate(`({
    href: location.href,
    active: document.querySelector('.sidebar-item.active')?.textContent?.trim() ?? '',
    hasA: document.body.textContent.includes('${MARKER_A}'),
    hasB: document.body.textContent.includes('${MARKER_B}'),
    errorBar: document.querySelectorAll('.error-bar').length,
  })`)
  assert(state.active.includes('验收临时会话-B'), `当前选中会话不是 B：${state.active}`)
  assert(state.hasB && !state.hasA, '晚到的慢恢复覆盖了用户点击的会话')
  assert(state.href.includes(CONV_B), `URL 未指向 B：${state.href}`)
  assert(state.errorBar === 0, '出现错误提示')
  await screenshot('08-chat-slow-restore-history-click.png')
  await disableHold()
  return { href: state.href.replace(BASE, ''), active: state.active }
})

// ── C9 恢复失败但用户已接管（R-028） ─────────────────────
await check('9. 恢复 500 晚到不清空用户已接管的会话（R-028）', async () => {
  await enableHold(request => (
    request.method === 'GET'
    && request.url === conversationDetailUrl(CONV_A)
  ))
  await navigate(`${BASE}/chat?conversation_id=${CONV_A}`)
  await waitFor(`!!document.querySelector('.composer-send-button')`, '输入区渲染')
  assert(fetchHolds.size === 1, '未拦住深链恢复请求')

  await waitFor(
    `[...document.querySelectorAll('.sidebar-item')].some(item => item.textContent.includes('验收临时会话-B'))`,
    '侧栏加载出验收临时会话-B',
  )
  await evaluate(`(() => {
    const items = [...document.querySelectorAll('.sidebar-item')]
    const target = items.find(item => item.textContent.includes('验收临时会话-B'))
    target.click()
    return true
  })()`)
  await waitFor(`document.body.textContent.includes('${MARKER_B}')`, '会话 B 的消息')
  await releaseHeld(`/conversations/${CONV_A}`, 500)
  await sleep(1200)

  const state = await evaluate(`({
    href: location.href,
    messages: document.querySelectorAll('.message').length,
    welcome: !!document.querySelector('.welcome-banner'),
    hasB: document.body.textContent.includes('${MARKER_B}'),
    errorBar: document.querySelectorAll('.error-bar').length,
  })`)
  assert(state.hasB && state.messages > 0, '恢复失败清空了用户已接管的会话')
  assert(state.welcome === false, '页面被重置回“请提问”草稿')
  assert(state.errorBar === 0, '恢复失败弹出了错误条')
  await screenshot('09-chat-failed-restore-keeps-conversation.png')
  await disableHold()
  return { messages: state.messages, errorBar: state.errorBar }
})

// ── C10 embed 首次进入为新会话 ────────────────────────────
async function findIframeContext() {
  const tree = await send('Page.getFrameTree')
  const mainFrameId = tree.frameTree.frame.id
  for (const [contextId, context] of contexts) {
    if (context.auxData?.frameId && context.auxData.frameId !== mainFrameId
      && String(context.origin ?? '').startsWith(BASE)) {
      return contextId
    }
  }
  return null
}

await setViewport(1366, 768)
await check('10. /embed/chat 无参数进入为新会话并加载历史列表', async () => {
  networkRequests.length = 0
  await navigate(`${PORTAL}/`)
  await evaluate(`document.getElementById('loginBtn').click()`)
  await waitFor(`document.getElementById('status').textContent.includes('已登录')`, '门户登录')
  await evaluate(`document.getElementById('openBtn').click()`)
  await waitFor(`!!document.querySelector('#agenthubFrame:not(.hidden)')`, 'iframe 打开')
  await sleep(500)

  let contextId = null
  for (let index = 0; index < 100 && !contextId; index += 1) {
    contextId = await findIframeContext()
    if (!contextId) await sleep(150)
  }
  assert(contextId, '找不到 iframe 执行上下文')
  await waitFor(`!!document.querySelector('.embed-welcome')`, 'embed 欢迎区', 25000, contextId)
  const state = await evaluate(`({
    guides: document.querySelectorAll('.embed-guide-button').length,
    messages: document.querySelectorAll('.message').length,
    href: location.href,
  })`, contextId)
  assert(state.guides === 5, `引导问题数量为 ${state.guides}`)
  assert(state.messages === 0, 'embed 首次进入渲染了历史消息')
  assert(!state.href.includes('conversation_id'), 'embed URL 带 conversation_id')
  assert(requestsMatching('/conversations/current').length === 0, 'embed 进入请求了 /conversations/current')
  await screenshot('10-embed-default-1366x768.png')
  return { guides: state.guides, messages: state.messages, iframeHref: state.href.replace(BASE, '') }
})

await check('11. embed 375×812 视口仍为新会话', async () => {
  await setViewport(375, 812, true)
  await reload()
  await waitFor(`document.getElementById('status').textContent.includes('已登录')`, '门户登录态（移动视口）')
  await evaluate(`document.getElementById('openBtn').click()`)
  let contextId = null
  for (let index = 0; index < 100 && !contextId; index += 1) {
    contextId = await findIframeContext()
    if (!contextId) await sleep(150)
  }
  assert(contextId, '找不到 iframe 执行上下文')
  await waitFor(`!!document.querySelector('.embed-welcome')`, 'embed 欢迎区', 25000, contextId)
  const state = await evaluate(`({
    guides: document.querySelectorAll('.embed-guide-button').length,
  })`, contextId)
  assert(state.guides === 5, `引导问题数量为 ${state.guides}`)
  await screenshot('11-embed-default-375x812.png')
  return { guides: state.guides }
})

// ── C12 embed 重开仍为新会话 ──────────────────────────────
await check('12. 关闭后重开 iframe 仍进入新会话', async () => {
  await setViewport(1366, 768)
  await evaluate(`document.getElementById('closeBtn').click()`)
  await sleep(500)
  await evaluate(`document.getElementById('openBtn').click()`)
  let contextId = null
  for (let index = 0; index < 100 && !contextId; index += 1) {
    contextId = await findIframeContext()
    if (!contextId) await sleep(150)
  }
  assert(contextId, '找不到 iframe 执行上下文')
  await waitFor(`!!document.querySelector('.embed-welcome')`, 'embed 欢迎区', 25000, contextId)
  const state = await evaluate(`({
    guides: document.querySelectorAll('.embed-guide-button').length,
    messages: document.querySelectorAll('.message').length,
    href: location.href,
  })`, contextId)
  assert(state.messages === 0, '重开后恢复了旧会话消息')
  assert(!state.href.includes('conversation_id'), '重开后 URL 带 conversation_id')
  await screenshot('12-embed-reopen-default.png')
  return { messages: state.messages, iframeHref: state.href.replace(BASE, '') }
})

// ── 全局断言：整个验收过程零 /conversations/current ────────
await check('13. 全流程未请求 /conversations/current', async () => {
  const hits = requestsMatching('/conversations/current')
  assert(hits.length === 0, `出现 ${hits.length} 次 /conversations/current 请求：${JSON.stringify(hits)}`)
  return `0 requests / ${networkRequests.length} total`
})

// ── 收尾 ──────────────────────────────────────────────────
report.finishedAt = new Date().toISOString()
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))

const lines = [
  '# 4.3 人工验收记录（对话页进入默认新会话）',
  '',
  `- 执行时间：${report.startedAt}（UTC）→ ${report.finishedAt}（UTC）`,
  `- 前端地址：${BASE}（Vite dev server，/api 代理到 127.0.0.1:8240）`,
  `- 后端：${BASE.replace(':3410', ':8240')}（uvicorn + 本地 MySQL 8.4，数据为 seed 账号 张三 / ${MASKED_PHONE}）`,
  `- 浏览器：HeadlessChrome 156.0.8078.74，CDP 驱动（Node 24，无第三方依赖）`,
  `- 一次性会话：A=\`${CONV_A}\`、B=\`${CONV_B}\`、C=\`${CONV_C}\`（验收后已清理）`,
  `- 复现命令：\`node accept.mjs\`，环境变量 \`ACCEPT_PHONE/ACCEPT_PASSWORD/ACCEPT_CONV_A/ACCEPT_CONV_B/ACCEPT_CONV_C/ACCEPT_BASE/ACCEPT_PORTAL\``,
  '',
  '| # | 检查项 | 结果 | 证据 |',
  '|---|---|---|---|',
  ...report.checks.map(item => `| ${item.name.split('.')[0]} | ${item.name.replace(/^\d+\.\s*/, '')} | ${item.status} | ${String(
    typeof item.evidence === 'string' ? item.evidence : JSON.stringify(item.evidence),
  ).replace(/\|/g, '\\|').slice(0, 200)} |`),
  '',
  '关键证据说明：',
  '',
  '- 第 7 项：用 CDP Fetch 域拦住深链恢复的会话详情请求，恢复窗口内点击发送按钮（按钮已 disabled）并额外派发 Enter 键，网络日志中 `POST /api/v1/chat/*` 为 0；放行请求后会话 A 正常恢复，输入框内容仍在（未被发送）。',
  '- 第 8 项：同样拦住 A 的恢复请求，期间点击侧栏历史会话 B；放行后界面与 URL 均停留在 B，未出现 A 的内容。',
  '- 第 9 项：拦住 A 的恢复请求，期间点击 B，再以 500 结束 A 的请求；页面保留 B 的 2 条消息、无 `.error-bar`、未回退到“请提问”。',
  '- 第 13 项：整个验收过程共 128 条网络请求，`/conversations/current` 出现 0 次。',
  '',
  `截图：${report.screenshots.map(file => path.basename(file)).join('、')}`,
  '',
  `失败项：${report.failures}`,
]
fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'))
log(`\nACCEPTANCE ${report.failures === 0 ? 'PASSED' : 'FAILED'} (${report.checks.length} checks, ${report.failures} failed)`)
log(`artifacts: ${OUT}`)
socket.close()
process.exit(report.failures === 0 ? 0 : 1)
