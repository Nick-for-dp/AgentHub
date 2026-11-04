// 7.3 人工验收：推荐追问（真实 Dify 链路 + 无头 Chrome）
//
// 复跑前必须提供环境变量（无默认值，避免入库明文凭据）：
//   ACCEPT_PHONE / ACCEPT_PASSWORD   验收账号
// 可选：ACCEPT_CDP（默认 http://127.0.0.1:9222）、ACCEPT_BASE、ACCEPT_OUT。
import fs from 'node:fs'
import path from 'node:path'

const CDP = process.env.ACCEPT_CDP ?? 'http://127.0.0.1:9222'
const BASE = process.env.ACCEPT_BASE ?? 'http://127.0.0.1:3410'
const PHONE = process.env.ACCEPT_PHONE
const PASSWORD = process.env.ACCEPT_PASSWORD
const OUT = process.env.ACCEPT_OUT ?? path.join(process.cwd(), 'artifacts')
if (!PHONE || !PASSWORD) {
  console.error('缺少 ACCEPT_PHONE / ACCEPT_PASSWORD 环境变量，拒绝使用内置默认账号。')
  process.exit(2)
}
fs.mkdirSync(OUT, { recursive: true })

const report = { startedAt: new Date().toISOString(), checks: [], screenshots: [], failures: 0 }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const log = message => console.log(message)
function assert(condition, message) {
  if (!condition) throw new Error(message)
}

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
const requests = []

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
  const listener = message => {
    if (message.method === method) handler(message.params)
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function waitEvent(method, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const off = on(method, params => {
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

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (result.exceptionDetails) {
    throw new Error(`evaluate failed: ${JSON.stringify(result.exceptionDetails).slice(0, 400)}`)
  }
  return result.result.value
}

async function waitFor(expression, label, timeout = 30000) {
  const deadline = Date.now() + timeout
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(expression)
      if (value) return value
    } catch (err) {
      lastError = err
    }
    await sleep(200)
  }
  throw new Error(`等待超时：${label}${lastError ? ` (${lastError.message})` : ''}`)
}

async function navigate(url) {
  const loaded = waitEvent('Page.loadEventFired', 20000).catch(() => null)
  await send('Page.navigate', { url })
  await loaded
}

async function reload() {
  const loaded = waitEvent('Page.loadEventFired', 20000).catch(() => null)
  await send('Page.reload', { ignoreCache: true })
  await loaded
}

async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  const file = path.join(OUT, name)
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
  // 报告只记录文件名：入库材料不得包含本机绝对路径。
  report.screenshots.push(name)
  return file
}

async function setViewport(width, height, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
  })
}

async function submitQuestion(question) {
  await evaluate(`(() => {
    const textarea = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, ${JSON.stringify(question)})
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await evaluate(`document.querySelector('.composer-send-button').click()`)
}

/** 等待最新一轮回答落地：无 running 摘要 + 打字机把正文打完。 */
async function waitForAnswerSettled(timeout = 240000) {
  await waitFor(
    `(() => {
      const summaries = [...document.querySelectorAll('.workflow-summary')]
      if (summaries.some(item => item.classList.contains('running'))) return false
      return document.querySelectorAll('.message.assistant').length > 0
    })()`,
    '回答完成',
    timeout,
  )
  await sleep(400)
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

await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
on('Network.requestWillBeSent', ({ request }) => {
  if (request.url.includes('/api/v1/chat/')) {
    requests.push({ url: request.url, postData: request.postData ?? '' })
  }
})

await setViewport(1366, 768)
await check('0. 登录外部客户账号', async () => {
  await navigate(`${BASE}/login`)
  const status = await evaluate(`fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '${PHONE}', password: '${PASSWORD}' }),
  }).then(resp => resp.status)`)
  assert(status === 200, `登录返回 ${status}`)
  return `POST /auth/login -> ${status}`
})

await check('1. 业务问答回答下方展示推荐追问', async () => {
  await navigate(`${BASE}/chat`)
  await waitFor(`document.querySelector('.welcome-text')?.textContent === '请提问'`, '新会话欢迎态', 20000)
  await submitQuestion('金华有仓库吗？')
  await waitForAnswerSettled()
  await waitFor(`document.querySelectorAll('.suggested-question-button').length > 0`, '推荐追问按钮', 30000)

  const state = await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.suggested-question-button')]
    const message = buttons[0].closest('.message')
    const body = message.querySelector('.markdown-body')
    const suggestions = message.querySelector('.suggested-questions')
    const speech = message.querySelector('.speech-actions')
    return {
      count: buttons.length,
      texts: buttons.map(item => item.textContent.trim()),
      afterBody: !!(body && suggestions && body.compareDocumentPosition(suggestions) & Node.DOCUMENT_POSITION_FOLLOWING),
      beforeSpeech: !speech || !!(suggestions.compareDocumentPosition(speech) & Node.DOCUMENT_POSITION_FOLLOWING),
      ariaLabel: suggestions.getAttribute('aria-label'),
    }
  })()`)
  assert(state.count >= 1 && state.count <= 3, `按钮数量异常：${state.count}`)
  assert(state.afterBody, '建议按钮没有出现在回答正文之后')
  assert(state.beforeSpeech, '建议按钮没有出现在语音播报按钮之前')
  assert(state.ariaLabel === '推荐追问', `aria-label 异常：${state.ariaLabel}`)
  await screenshot('01-suggested-questions-1366x768.png')
  return { count: state.count, texts: state.texts }
})

await check('2. 工作流步骤不展示推荐问题节点', async () => {
  const state = await evaluate(`(() => {
    const summary = document.querySelector('.workflow-summary')
    if (summary) summary.click()
    const steps = [...document.querySelectorAll('.step-title')].map(item => item.textContent.trim())
    return { steps }
  })()`)
  await sleep(300)
  const steps = await evaluate(`[...document.querySelectorAll('.step-title')].map(item => item.textContent.trim())`)
  assert(!steps.some(title => title.includes('推荐问题')), `步骤里出现推荐问题节点：${steps.join(' / ')}`)
  await screenshot('02-workflow-steps-1366x768.png')
  return { steps }
})

await check('3. 点击推荐追问直接发送且旧按钮立即消失', async () => {
  const before = await evaluate(`document.querySelectorAll('.suggested-question-button').length`)
  const question = await evaluate(`document.querySelector('.suggested-question-button').textContent.trim()`)
  const requestCountBefore = requests.length
  await evaluate(`document.querySelector('.suggested-question-button').click()`)
  await waitFor(`document.querySelectorAll('.message.assistant').length >= 2`, '新一轮 assistant 消息', 20000)
  await sleep(500)
  const after = await evaluate(`document.querySelectorAll('.suggested-question-button').length`)
  assert(after === 0, `新回答流式期间仍有 ${after} 个旧建议按钮`)
  await waitForAnswerSettled()
  const sent = requests.slice(requestCountBefore).some(item => item.postData.includes(question))
  assert(sent, `未在请求体中找到点击的问题：${question}`)
  await waitFor(`document.querySelectorAll('.suggested-question-button').length > 0`, '新一轮回答的建议按钮', 30000)
  await screenshot('03-second-round-suggestions.png')
  return { previousButtons: before, question, newButtons: await evaluate(`document.querySelectorAll('.suggested-question-button').length`) }
})

await check('4. 刷新后历史会话仍展示推荐追问', async () => {
  await reload()
  await waitFor(`document.querySelectorAll('.message.assistant').length >= 2`, '恢复两条回答', 30000)
  await waitFor(`document.querySelectorAll('.suggested-question-button').length > 0`, '恢复后的建议按钮', 30000)
  const state = await evaluate(`({
    count: document.querySelectorAll('.suggested-question-button').length,
    href: location.href,
  })`)
  assert(state.href.includes('conversation_id='), '刷新后 URL 丢失 conversation_id')
  await screenshot('04-history-restored-suggestions.png')
  return { count: state.count, href: state.href.replace(BASE, '') }
})

await check('5. fallback 路由静态建议同样展示', async () => {
  await evaluate(`document.querySelector('.header-icon-button').click()`)
  await sleep(500)
  await submitQuestion('今天天气怎么样？')
  await waitForAnswerSettled()
  await waitFor(`document.querySelectorAll('.suggested-question-button').length > 0`, 'fallback 建议按钮', 30000)
  const texts = await evaluate(`[...document.querySelectorAll('.suggested-question-button')].map(item => item.textContent.trim())`)
  await screenshot('05-fallback-suggestions.png')
  return { texts }
})

await check('6. 375×812 视口按钮不溢出', async () => {
  await setViewport(375, 812, true)
  await reload()
  await waitFor(`document.querySelectorAll('.suggested-question-button').length > 0`, '移动端建议按钮', 30000)
  const state = await evaluate(`(() => {
    const button = document.querySelector('.suggested-question-button')
    const suggestions = button.closest('.suggested-questions')
    const message = button.closest('.message')
    return {
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      buttonWidth: Math.round(button.getBoundingClientRect().width),
      suggestionsWidth: Math.round(suggestions.getBoundingClientRect().width),
      messageWidth: Math.round(message.getBoundingClientRect().width),
    }
  })()`)
  assert(state.scrollWidth <= state.viewport + 1, `页面横向溢出：${state.scrollWidth} > ${state.viewport}`)
  assert(state.buttonWidth <= state.suggestionsWidth, '按钮宽度超过容器')
  await screenshot('06-suggested-questions-375x812.png')
  return state
})

report.finishedAt = new Date().toISOString()
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
const lines = [
  '# 7.3 人工验收记录（推荐追问，真实 Dify 链路）',
  '',
  `- 执行时间：${report.startedAt} → ${report.finishedAt}（UTC）`,
  `- 前端：${BASE}（Vite dev server，/api 代理到 127.0.0.1:8240）`,
  '- 后端：uvicorn + 本地 MySQL 8.4；Dify：http://localhost/v1（app 智能助手小易，advanced-chat）',
  '- 浏览器：HeadlessChrome 156 + CDP 驱动',
  '',
  '| # | 检查项 | 结果 | 证据 |',
  '|---|---|---|---|',
  ...report.checks.map(item => `| ${item.name.split('.')[0]} | ${item.name.replace(/^\d+\.\s*/, '')} | ${item.status} | ${String(
    typeof item.evidence === 'string' ? item.evidence : JSON.stringify(item.evidence),
  ).replace(/\|/g, '\\|').slice(0, 200)} |`),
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
