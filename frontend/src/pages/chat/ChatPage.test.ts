// @vitest-environment happy-dom

import { defineComponent, nextTick } from 'vue'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  currentRoute: {
    value: {
      meta: {} as Record<string, unknown>,
      query: {} as Record<string, unknown>,
    },
  },
  authState: {
    currentUser: null as { name: string; is_admin?: boolean } | null,
    isLoggedIn: false,
  },
  clearSession: vi.fn(),
  doLogout: vi.fn(),
  ensureFreshSessionForChat: vi.fn(),
  streamChat: vi.fn(),
  createConversation: vi.fn(),
  deleteConversation: vi.fn(),
  getConversation: vi.fn(),
  getConversationMessages: vi.fn(),
  listConversations: vi.fn(),
  exchangeEmbedToken: vi.fn(),
  getEmbedSession: vi.fn(),
  logoutEmbedSession: vi.fn(),
  setEmbedSessionActive: vi.fn(),
  randomUUID: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    currentRoute: mocks.currentRoute,
    push: mocks.push,
    replace: mocks.replace,
  }),
}))

vi.mock('../../stores/auth', () => ({
  useAuthStore: () => ({
    ...mocks.authState,
    clearSession: mocks.clearSession,
    doLogout: mocks.doLogout,
    ensureFreshSessionForChat: mocks.ensureFreshSessionForChat,
  }),
}))

vi.mock('../../api/chat', () => ({
  streamChat: mocks.streamChat,
}))

vi.mock('../../api/conversations', () => ({
  createConversation: mocks.createConversation,
  deleteConversation: mocks.deleteConversation,
  getConversation: mocks.getConversation,
  getConversationMessages: mocks.getConversationMessages,
  listConversations: mocks.listConversations,
}))

vi.mock('../../api/embed', () => ({
  exchangeEmbedToken: mocks.exchangeEmbedToken,
  getEmbedSession: mocks.getEmbedSession,
  logoutEmbedSession: mocks.logoutEmbedSession,
}))

vi.mock('../../utils/embedAuth', () => ({
  setEmbedSessionActive: mocks.setEmbedSessionActive,
}))

vi.mock('../../utils/uuid', () => ({
  randomUUID: mocks.randomUUID,
}))

import ChatPage from './ChatPage.vue'
import {
  EMBED_GUIDE_QUESTIONS,
  EMBED_WELCOME_LINES,
} from './embedWelcome'

const PassThrough = defineComponent({
  template: '<div><slot /><slot name="overlay" /></div>',
})

const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: {
    disabled: Boolean,
    loading: Boolean,
  },
  emits: ['click'],
  template: `
    <button v-bind="$attrs" :disabled="disabled" @click="$emit('click', $event)">
      <slot name="icon" />
      <slot />
    </button>
  `,
})

const TextareaStub = defineComponent({
  props: {
    value: {
      type: String,
      default: '',
    },
    disabled: Boolean,
  },
  emits: ['update:value', 'press-enter'],
  template: `
    <textarea
      :value="value"
      :disabled="disabled"
      @input="$emit('update:value', $event.target.value)"
      @keydown.enter="$emit('press-enter', $event)"
    />
  `,
})

const AlertStub = defineComponent({
  props: {
    message: {
      type: String,
      default: '',
    },
  },
  template: '<div class="error-message">{{ message }}</div>',
})

const PopconfirmStub = defineComponent({
  emits: ['confirm'],
  template: `
    <div>
      <slot />
      <button type="button" class="popconfirm-confirm" @click="$emit('confirm')">确认</button>
    </div>
  `,
})

function mountChatPage() {
  return shallowMount(ChatPage, {
    global: {
      stubs: {
        'a-alert': AlertStub,
        'a-button': ButtonStub,
        'a-collapse': PassThrough,
        'a-collapse-panel': PassThrough,
        'a-dropdown': PassThrough,
        'a-menu': PassThrough,
        'a-menu-divider': defineComponent({ template: '<div />' }),
        'a-menu-item': PassThrough,
        'a-popconfirm': PopconfirmStub,
        'a-textarea': TextareaStub,
        'a-tooltip': PassThrough,
      },
    },
  })
}

function configureAuthenticatedEmbedSession() {
  mocks.currentRoute.value = { meta: { embed: true }, query: {} }
  mocks.getEmbedSession.mockResolvedValue({
    authenticated: true,
    expires_in: 3600,
  })
}

/** 打开带 conversation_id 的深链，这是默认入口之外唯一的自动恢复入口。 */
function openDeepLink(conversationId = 'conversation-1', embed = false) {
  mocks.currentRoute.value = {
    meta: embed ? { embed: true } : {},
    query: { conversation_id: conversationId },
  }
}

/** 让深链恢复返回指定会话与历史消息。 */
function mockStoredConversation(
  conversation = storedConversation(),
  messages = [storedAssistantMessage('message-1', [])],
) {
  mocks.getConversation.mockResolvedValue(conversation)
  mocks.getConversationMessages.mockResolvedValue(messages)
}

function setWindowWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  })
}

function makeEmbedToken(jti: string): string {
  const payload = btoa(JSON.stringify({ jti }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
  return `header.${payload}.signature`
}

function storedConversation(id = 'conversation-1') {
  return {
    id,
    agent_id: 'agent-1',
    agent_code: 'qa',
    user_id: 'user-1',
    title: '历史会话',
    provider: 'dify',
    status: 'ACTIVE',
    last_message_at: '2026-09-21T08:00:00Z',
    created_at: '2026-09-21T08:00:00Z',
    updated_at: '2026-09-21T08:00:00Z',
  }
}

function storedAssistantMessage(
  id: string,
  steps: Array<Record<string, unknown>>,
  status = 'COMPLETED',
) {
  return {
    id,
    conversation_id: 'conversation-1',
    sequence_no: 1,
    role: 'ASSISTANT',
    content: '这是历史回答',
    thought: '',
    steps,
    status,
    created_at: '2026-09-21T08:00:00Z',
    updated_at: '2026-09-21T08:00:00Z',
  }
}

async function submitQuestion(wrapper: ReturnType<typeof mountChatPage>, question: string) {
  await wrapper.find('textarea').setValue(question)
  await wrapper.find('.composer-send-button').trigger('click')
}

describe('ChatPage', () => {
  beforeEach(() => {
    let uuidSequence = 0
    vi.clearAllMocks()
    // 让路由 mock 真正应用 replace({ query })：聊天页按 URL 判断恢复目标，
    // 只记录调用而不更新 query 会让 URL 相关守卫无法被测试覆盖。
    mocks.replace.mockImplementation((location: { query?: Record<string, unknown> }) => {
      mocks.currentRoute.value = {
        ...mocks.currentRoute.value,
        query: { ...(location.query ?? {}) },
      }
      return Promise.resolve()
    })
    setWindowWidth(1280)
    mocks.randomUUID.mockImplementation(() => `generated-${++uuidSequence}`)
    mocks.currentRoute.value = { meta: {}, query: {} }
    mocks.authState.currentUser = null
    mocks.authState.isLoggedIn = false
    mocks.ensureFreshSessionForChat.mockResolvedValue(true)
    mocks.listConversations.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 30,
    })
    mocks.getEmbedSession.mockResolvedValue({
      authenticated: false,
      expires_in: 0,
    })
    mocks.logoutEmbedSession.mockResolvedValue({ revoked: true })
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the unified sign-in prompt in embed and standard modes', async () => {
    mocks.currentRoute.value.meta = { embed: true }

    const embedPage = mountChatPage()
    await flushPromises()

    expect(embedPage.find('.hint-banner').text()).toContain('请先登录')
    expect(embedPage.text()).not.toContain('请先登录官网')
    embedPage.unmount()

    mocks.currentRoute.value = { meta: {}, query: {} }
    const standardPage = mountChatPage()
    await flushPromises()

    expect(standardPage.find('.hint-banner').text()).toContain('请先登录')
    standardPage.unmount()
  })

  it('uses a compact drawer for embed widths below 1180px', async () => {
    setWindowWidth(1024)
    configureAuthenticatedEmbedSession()

    const wrapper = mountChatPage()
    await flushPromises()

    const sidebar = wrapper.find('.conversation-sidebar')
    expect(sidebar.classes()).toContain('sidebar-collapsed')
    expect(sidebar.classes()).toContain('sidebar-drawer')
    expect(wrapper.find('.sidebar-overlay').exists()).toBe(false)

    await wrapper.find('.sidebar-toggle-btn').trigger('click')
    await nextTick()

    expect(wrapper.find('.conversation-sidebar').classes()).not.toContain('sidebar-collapsed')
    expect(wrapper.find('.sidebar-overlay').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the side-by-side embed layout at 1180px and above', async () => {
    setWindowWidth(1180)
    configureAuthenticatedEmbedSession()

    const wrapper = mountChatPage()
    await flushPromises()

    const sidebar = wrapper.find('.conversation-sidebar')
    expect(sidebar.classes()).not.toContain('sidebar-collapsed')
    expect(sidebar.classes()).not.toContain('sidebar-drawer')
    expect(wrapper.find('.sidebar-overlay').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the standard chat desktop layout unchanged at 1024px', async () => {
    setWindowWidth(1024)
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true

    const wrapper = mountChatPage()
    await flushPromises()

    const sidebar = wrapper.find('.conversation-sidebar')
    expect(sidebar.classes()).not.toContain('sidebar-collapsed')
    expect(sidebar.classes()).not.toContain('sidebar-drawer')
    wrapper.unmount()
  })

  it('shows the embed welcome and exactly five configured guide questions in order', async () => {
    configureAuthenticatedEmbedSession()

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.embed-welcome-text').text()).toBe(EMBED_WELCOME_LINES[0])
    expect(wrapper.find('.embed-welcome-question').text()).toBe(EMBED_WELCOME_LINES[1])
    const guideButtons = wrapper.findAll('.embed-guide-button')
    expect(guideButtons).toHaveLength(5)
    expect(guideButtons.map(button => button.text())).toEqual(
      EMBED_GUIDE_QUESTIONS.map(item => item.text),
    )
    expect(guideButtons[0].element).toBeInstanceOf(HTMLButtonElement)
    expect(wrapper.find('.welcome-banner').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the generic welcome prompt without exposing the agent code', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.welcome-text').text()).toBe('请提问')
    expect(wrapper.find('.embed-welcome').exists()).toBe(false)
    expect(wrapper.findAll('.embed-guide-button')).toHaveLength(0)
    expect(wrapper.text()).not.toContain('qa')
    expect(wrapper.text()).not.toContain('Agent')
    wrapper.unmount()
  })

  it('disables guide questions while restoring a deep-linked embed conversation', async () => {
    configureAuthenticatedEmbedSession()
    openDeepLink('conversation-1', true)
    let resolveConversation!: (value: ReturnType<typeof storedConversation>) => void
    mocks.getConversation.mockImplementation(() => new Promise((resolve) => {
      resolveConversation = resolve
    }))
    mocks.getConversationMessages.mockResolvedValue([])

    const wrapper = mountChatPage()
    await flushPromises()

    const guideButtons = wrapper.findAll('.embed-guide-button')
    expect(guideButtons).toHaveLength(5)
    for (const button of guideButtons) {
      expect((button.element as HTMLButtonElement).disabled).toBe(true)
    }

    await guideButtons[0].trigger('click')
    await flushPromises()
    expect(mocks.streamChat).not.toHaveBeenCalled()

    resolveConversation(storedConversation())
    await flushPromises()

    expect((wrapper.findAll('.embed-guide-button')[0].element as HTMLButtonElement).disabled).toBe(false)
    wrapper.unmount()
  })

  it('sends a guide question through the existing chat flow without prefilling the input', async () => {
    configureAuthenticatedEmbedSession()
    mocks.streamChat.mockResolvedValue(undefined)
    const question = EMBED_GUIDE_QUESTIONS[1].text

    const wrapper = mountChatPage()
    await flushPromises()
    await wrapper.findAll('.embed-guide-button')[1].trigger('click')
    await flushPromises()

    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
    expect(mocks.streamChat.mock.calls[0][0]).toBe('qa')
    expect(mocks.streamChat.mock.calls[0][1]).toMatchObject({
      question,
      stream: true,
      conversation_id: undefined,
      start_new_conversation: true,
    })
    expect(wrapper.text()).toContain(question)
    expect(wrapper.find('.embed-welcome').exists()).toBe(false)
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })

  it('ignores rapid repeated guide question clicks while the first request is pending', async () => {
    configureAuthenticatedEmbedSession()
    let resolveStream!: () => void
    mocks.streamChat.mockImplementation(() => new Promise<void>((resolve) => {
      resolveStream = resolve
    }))

    const wrapper = mountChatPage()
    await flushPromises()
    const guideButton = wrapper.findAll('.embed-guide-button')[0]
    await Promise.all([
      guideButton.trigger('click'),
      guideButton.trigger('click'),
    ])
    await flushPromises()

    expect(mocks.streamChat).toHaveBeenCalledTimes(1)

    resolveStream()
    await flushPromises()
    wrapper.unmount()
  })

  it('requests a new embed token after a 401 without showing an error', async () => {
    configureAuthenticatedEmbedSession()
    mocks.streamChat.mockRejectedValue({
      status: 401,
      message: 'embed session expired',
    })

    const wrapper = mountChatPage()
    await flushPromises()
    await wrapper.findAll('.embed-guide-button')[0].trigger('click')
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(mocks.setEmbedSessionActive).toHaveBeenLastCalledWith(false)
    expect(wrapper.find('.hint-banner').text()).toContain('请先登录')
    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('enters a new conversation draft on open without restoring the latest conversation', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation()],
      total: 1,
      page: 1,
      page_size: 30,
    })
    mocks.streamChat.mockImplementation(
      async (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({ conversation_id: 'new-conversation' })
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()

    // 默认入口：不请求 /conversations/current（该封装已从前端移除），也不加载任何历史会话详情，
    // URL 本来就没有 conversation_id，因此不做多余的路由 replace。
    expect(mocks.getConversation).not.toHaveBeenCalled()
    expect(mocks.getConversationMessages).not.toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('这是历史回答')
    // 侧栏历史列表照常加载，用户仍可显式点击进入。
    expect(wrapper.findAll('.sidebar-item')).toHaveLength(1)
    expect(mocks.createConversation).not.toHaveBeenCalled()

    const listCallsBeforeNew = mocks.listConversations.mock.calls.length
    await wrapper.find('.header-icon-button').trigger('click')
    await flushPromises()

    expect(mocks.createConversation).not.toHaveBeenCalled()
    expect(mocks.listConversations).toHaveBeenCalledTimes(listCallsBeforeNew)
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)

    await submitQuestion(wrapper, '第一条新问题')
    await flushPromises()

    const firstPayload = mocks.streamChat.mock.calls[0][1] as Record<string, unknown>
    expect(firstPayload).toMatchObject({
      question: '第一条新问题',
      start_new_conversation: true,
      conversation_id: undefined,
    })

    await submitQuestion(wrapper, '后续问题')
    await flushPromises()

    const secondPayload = mocks.streamChat.mock.calls[1][1] as Record<string, unknown>
    expect(secondPayload.conversation_id).toBe('new-conversation')
    expect(secondPayload.start_new_conversation).toBeUndefined()
    wrapper.unmount()
  })

  it('no longer exposes a current-conversation client to the chat page', async () => {
    // 默认入口不再请求 GET /conversations/current；这里校验真实模块已不导出该封装，
    // 避免有人重新引入调用而测试仍然通过。
    const conversationsApi = await vi.importActual<Record<string, unknown>>('../../api/conversations')
    expect('getCurrentConversation' in conversationsApi).toBe(false)
  })

  it('restores a conversation when the user clicks it in the sidebar', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation()],
      total: 1,
      page: 1,
      page_size: 30,
    })
    mockStoredConversation()
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.welcome-banner').exists()).toBe(true)

    await wrapper.findAll('.sidebar-item')[0].trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('这是历史回答')
    expect(mocks.replace).toHaveBeenCalledWith({ query: { conversation_id: 'conversation-1' } })
    expect(wrapper.find('.sidebar-item.active').text()).toContain('历史会话')

    await submitQuestion(wrapper, '继续追问')
    await flushPromises()

    const payload = mocks.streamChat.mock.calls[0][1] as Record<string, unknown>
    expect(payload.conversation_id).toBe('conversation-1')
    expect(payload.start_new_conversation).toBeUndefined()
    wrapper.unmount()
  })

  it('falls back to a new draft when the deep-linked conversation fails to load', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mocks.getConversation.mockRejectedValue({ response: { status: 500 } })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: {} })
    wrapper.unmount()
  })

  it('keeps auxiliary history failures silent', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mocks.getConversation.mockImplementation(async (id: string) => {
      if (id === 'conversation-1') return storedConversation()
      throw { response: { status: 500 } }
    })
    mocks.getConversationMessages.mockResolvedValue([storedAssistantMessage('message-1', [])])
    const secondConversation = {
      ...storedConversation('conversation-2'),
      title: '第二个会话',
    }
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation(), secondConversation],
      total: 2,
      page: 1,
      page_size: 30,
    })
    mocks.deleteConversation.mockRejectedValue({ response: { status: 500 } })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.text()).toContain('这是历史回答')

    await wrapper.findAll('.sidebar-item')[1].trigger('click')
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.text()).toContain('这是历史回答')
    expect(wrapper.find('.sidebar-item.active').text()).toContain('历史会话')

    await wrapper.find('.sidebar-delete-btn').trigger('click')
    await wrapper.find('.popconfirm-confirm').trigger('click')
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.findAll('.sidebar-item')).toHaveLength(2)
    wrapper.unmount()
  })

  it('keeps conversation list failures silent', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.listConversations.mockRejectedValue({ response: { status: 500 } })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    wrapper.unmount()
  })

  it('ignores a stale restore 401 after the embed renew generation takes over', async () => {
    vi.useFakeTimers()
    configureAuthenticatedEmbedSession()
    mocks.getEmbedSession.mockResolvedValue({ authenticated: true, expires_in: 60 })
    openDeepLink('conversation-1', true)
    let rejectOldRestore!: (reason: unknown) => void
    mocks.getConversation
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectOldRestore = reject
      }))
      .mockResolvedValue(storedConversation())
    mocks.getConversationMessages.mockResolvedValue([storedAssistantMessage('message-1', [])])
    mocks.exchangeEmbedToken.mockResolvedValue({
      authenticated: true,
      expires_in: 3600,
    })
    mocks.randomUUID.mockReturnValueOnce('renew-token-request').mockReturnValue('generated-id')

    const wrapper = mountChatPage()
    await flushPromises()

    // 恢复仍挂起时 embed session 临近过期，触发续期请求。
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(mocks.exchangeEmbedToken).not.toHaveBeenCalled()

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:8300',
      data: {
        type: 'AGENTHUB_EMBED_TOKEN',
        request_id: 'renew-token-request',
        token: makeEmbedToken('renewed-jti'),
      },
    }))
    await flushPromises()

    expect(mocks.exchangeEmbedToken).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('这是历史回答')

    // 旧代际的 401 晚到：必须被丢弃，不再踢登录态、不弹错、也不显示未登录提示。
    rejectOldRestore({ response: { status: 401 } })
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.find('.hint-banner').exists()).toBe(false)
    expect(wrapper.text()).toContain('这是历史回答')
    wrapper.unmount()
  })

  it('restores the deep-linked conversation once the exchange generation takes over', async () => {
    configureAuthenticatedEmbedSession()
    openDeepLink('conversation-1', true)
    mocks.getConversation
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValue(storedConversation())
    mocks.getConversationMessages.mockResolvedValue([storedAssistantMessage('message-1', [])])
    mocks.exchangeEmbedToken.mockResolvedValue({
      authenticated: true,
      expires_in: 3600,
    })
    mocks.randomUUID
      .mockReturnValueOnce('unauthorized-token-request')
      .mockReturnValue('generated-id')

    const wrapper = mountChatPage()
    await flushPromises()

    // 初次恢复发现 embed session 过期：请求新 token，不弹错，也不落入旧会话。
    expect(mocks.getConversation).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.error-message').exists()).toBe(false)

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:8300',
      data: {
        type: 'AGENTHUB_EMBED_TOKEN',
        request_id: 'unauthorized-token-request',
        token: makeEmbedToken('renewed-jti'),
      },
    }))
    await flushPromises()

    expect(mocks.exchangeEmbedToken).toHaveBeenCalledTimes(1)
    expect(mocks.getConversation).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('这是历史回答')
    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.find('.hint-banner').exists()).toBe(false)
    expect((wrapper.find('.header-icon-button').element as HTMLButtonElement).disabled).toBe(false)
    // 首次鉴权失败期间不刷新历史列表（无会话权限），换 token 成功后补刷新一次。
    expect(mocks.listConversations).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('shows the unified error when embed token exchange finally fails', async () => {
    configureAuthenticatedEmbedSession()
    mocks.getEmbedSession.mockResolvedValue({
      authenticated: false,
      expires_in: 0,
    })
    mocks.exchangeEmbedToken.mockRejectedValue(new Error('exchange failed'))
    mocks.randomUUID
      .mockReturnValueOnce('initial-token-request')
      .mockReturnValue('generated-id')

    const wrapper = mountChatPage()
    await flushPromises()

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:8300',
      data: {
        type: 'AGENTHUB_EMBED_TOKEN',
        request_id: 'initial-token-request',
        token: makeEmbedToken('failed-jti'),
      },
    }))
    await flushPromises()

    expect(wrapper.find('.error-message').text()).toBe('抱歉，出错了')
    expect(mocks.setEmbedSessionActive).toHaveBeenLastCalledWith(false)
    wrapper.unmount()
  })

  it('keeps restored workflow details collapsed until the summary is expanded', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mockStoredConversation(storedConversation(), [
      storedAssistantMessage('finished-message', [
        {
          node_id: 'retrieval-1',
          node_type: 'knowledge-retrieval',
          title: '检索知识库',
          status: 'finished',
          elapsed_time: 0.4,
        },
      ]),
      storedAssistantMessage('failed-message', [
        {
          node_id: 'answer-1',
          node_type: 'code',
          title: '生成回答',
          status: 'failed',
          elapsed_time: 1.2,
        },
      ]),
    ])

    const wrapper = mountChatPage()
    await flushPromises()

    const summaries = wrapper.findAll('.workflow-summary')
    expect(summaries).toHaveLength(2)
    expect(summaries[0].text()).toContain('已完成')
    expect(summaries[0].text()).not.toContain('最近完成')
    expect(summaries[0].find('.workflow-detail').exists()).toBe(false)
    expect(summaries[1].text()).toContain('工作流执行失败')
    expect(summaries[1].find('.workflow-detail').text()).toBe('失败节点：生成回答')
    expect(wrapper.findAll('.step-list')).toHaveLength(0)
    expect(summaries[0].attributes('aria-expanded')).toBe('false')

    await summaries[0].trigger('click')
    await nextTick()

    expect(wrapper.findAll('.step-list')).toHaveLength(1)
    expect(wrapper.find('.step-list').text()).toContain('检索知识库')
    expect(summaries[0].attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('uses message and node failure before streaming and completion', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mockStoredConversation(storedConversation(), [
      storedAssistantMessage('completed-message', [
        {
          node_id: 'retrieval-1',
          node_type: 'knowledge-retrieval',
          title: '检索知识库',
          status: 'finished',
          elapsed_time: 0.4,
        },
      ]),
      storedAssistantMessage('failed-message', [
        {
          node_id: 'retrieval-2',
          node_type: 'knowledge-retrieval',
          title: '检索知识库',
          status: 'finished',
          elapsed_time: 0.3,
        },
      ], 'FAILED'),
      storedAssistantMessage('interrupted-message', [], 'INTERRUPTED'),
    ])

    const wrapper = mountChatPage()
    await flushPromises()

    const summaries = wrapper.findAll('.workflow-summary')
    expect(summaries).toHaveLength(3)
    expect(summaries[0].text()).toContain('已完成')
    expect(summaries[1].text()).toContain('工作流执行失败')
    expect(summaries[2].text()).toContain('工作流执行失败')
    expect(summaries[2].find('.workflow-detail').text()).toBe('消息处理失败')
    wrapper.unmount()
  })

  it('marks a message failed when SSE errors after emitting a workflow node', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.streamChat.mockImplementation(
      async (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({
          event: 'node_started',
          node: {
            node_id: 'retrieval-1',
            node_type: 'knowledge-retrieval',
            title: '检索知识库',
            status: 'running',
          },
        })
        throw { status: 500, message: 'stream failed after node' }
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '会失败的问题')
    await flushPromises()

    expect(wrapper.find('.error-message').text()).toBe('抱歉，出错了')
    expect(wrapper.find('.workflow-title').text()).toBe('工作流执行失败')
    expect(wrapper.find('.workflow-summary').classes()).toContain('failed')
    wrapper.unmount()
  })

  it('shows the customer-facing running title', async () => {
    vi.useFakeTimers()
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    let resolveStream!: () => void
    mocks.streamChat.mockImplementation(
      (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({
          event: 'node_started',
          node: {
            node_id: 'retrieval-1',
            node_type: 'knowledge-retrieval',
            title: '检索知识库',
            status: 'running',
          },
        })
        return new Promise<void>((resolve) => {
          resolveStream = resolve
        })
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '金华有仓库吗？')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(600)
    await nextTick()

    expect(wrapper.find('.workflow-title').text()).toBe('正在搜索')
    expect(wrapper.find('.step-list').exists()).toBe(false)
    expect(wrapper.find('.workflow-summary').classes()).toContain('running')

    resolveStream()
    await flushPromises()
    await nextTick()

    expect(wrapper.find('.workflow-title').text()).toBe('已完成')
    expect(wrapper.find('.workflow-detail').exists()).toBe(false)
    expect(wrapper.find('.workflow-summary').classes()).toContain('finished')
    wrapper.unmount()
  })

  it.each([403, 503, 500])(
    'shows only the unified message for a %s stream error',
    async (status) => {
      mocks.authState.currentUser = { name: '测试用户' }
      mocks.authState.isLoggedIn = true
      mocks.streamChat.mockRejectedValue({
        status,
        message: `内部错误 ${status}`,
      })

      const wrapper = mountChatPage()
      await flushPromises()
      await submitQuestion(wrapper, '测试问题')
      await flushPromises()

      expect(wrapper.find('.error-message').text()).toBe('抱歉，出错了')
      expect(wrapper.text()).not.toContain(`内部错误 ${status}`)
      wrapper.unmount()
    },
  )

  it('still clears the session and redirects on a 401 stream error', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.streamChat.mockRejectedValue({
      status: 401,
      message: '会话已过期',
    })

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '测试问题')
    await flushPromises()

    expect(wrapper.find('.error-message').text()).toBe('抱歉，出错了')
    expect(mocks.clearSession).toHaveBeenCalledTimes(1)
    expect(mocks.push).toHaveBeenCalledWith('/login')
    expect(wrapper.text()).not.toContain('会话已过期')
    wrapper.unmount()
  })

  it('restores the conversation from the URL and continues it for later messages', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mockStoredConversation()
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    expect(mocks.getConversation).toHaveBeenCalledWith('conversation-1')
    expect(mocks.getConversationMessages).toHaveBeenCalledWith('conversation-1')
    expect(wrapper.text()).toContain('这是历史回答')
    expect(mocks.replace).toHaveBeenCalledWith({ query: { conversation_id: 'conversation-1' } })

    await submitQuestion(wrapper, '继续追问')
    await flushPromises()

    const payload = mocks.streamChat.mock.calls[0][1] as Record<string, unknown>
    expect(payload).toMatchObject({
      question: '继续追问',
      conversation_id: 'conversation-1',
    })
    expect(payload.start_new_conversation).toBeUndefined()
    wrapper.unmount()
  })

  it('blocks sending while a deep-linked conversation is still restoring', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    let resolveConversation!: (value: ReturnType<typeof storedConversation>) => void
    mocks.getConversation.mockImplementation(() => new Promise((resolve) => {
      resolveConversation = resolve
    }))
    mocks.getConversationMessages.mockResolvedValue([storedAssistantMessage('message-1', [])])
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    await wrapper.find('textarea').setValue('恢复期间发送')
    await flushPromises()

    // 输入框保持可编辑，但恢复未完成前发送按钮禁用，键入与点击都不得发起会话请求。
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).disabled).toBe(false)
    expect((wrapper.find('.composer-send-button').element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('.composer-send-button').trigger('click')
    await flushPromises()
    expect(mocks.streamChat).not.toHaveBeenCalled()

    // 回车发送同样被 send() 入口守卫拦截（不只依赖按钮 disabled）。
    await wrapper.find('textarea').trigger('keydown.enter')
    await flushPromises()
    expect(mocks.streamChat).not.toHaveBeenCalled()

    resolveConversation(storedConversation())
    await flushPromises()

    expect(wrapper.text()).toContain('这是历史回答')
    expect(mocks.streamChat).not.toHaveBeenCalled()

    // 恢复完成后恢复出的会话可正常续接。
    await submitQuestion(wrapper, '恢复完成后再发送')
    await flushPromises()

    expect(mocks.streamChat.mock.calls[0][1]).toMatchObject({
      question: '恢复完成后再发送',
      conversation_id: 'conversation-1',
    })
    expect((mocks.streamChat.mock.calls[0][1] as Record<string, unknown>).start_new_conversation).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps the conversation the user opened while a slow deep-link restore is pending', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink('conversation-1')
    let resolveSlowRestore!: (value: ReturnType<typeof storedConversation>) => void
    mocks.getConversation.mockImplementation((id: string) => {
      if (id === 'conversation-1') {
        return new Promise((resolve) => {
          resolveSlowRestore = resolve
        })
      }
      return Promise.resolve(storedConversation('conversation-2'))
    })
    mocks.getConversationMessages.mockResolvedValue([
      { ...storedAssistantMessage('message-2', []), content: '第二个会话的回答' },
    ])
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation(), { ...storedConversation('conversation-2'), title: '第二个会话' }],
      total: 2,
      page: 1,
      page_size: 30,
    })

    const wrapper = mountChatPage()
    await flushPromises()

    await wrapper.findAll('.sidebar-item')[1].trigger('click')
    await flushPromises()

    expect(wrapper.find('.sidebar-item.active').text()).toContain('第二个会话')
    expect(wrapper.text()).toContain('第二个会话的回答')

    // 慢到的深链恢复不得把用户点击的会话覆盖回 A。
    resolveSlowRestore(storedConversation('conversation-1'))
    await flushPromises()

    expect(wrapper.find('.sidebar-item.active').text()).toContain('第二个会话')
    expect(wrapper.text()).toContain('第二个会话的回答')
    expect(wrapper.text()).not.toContain('这是历史回答')
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: { conversation_id: 'conversation-2' } })
    expect(wrapper.find('.error-message').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the conversation the user opened when a pending deep-link restore fails', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink('conversation-1')
    let rejectSlowRestore!: (reason: unknown) => void
    mocks.getConversation.mockImplementation((id: string) => {
      if (id === 'conversation-1') {
        return new Promise((_resolve, reject) => {
          rejectSlowRestore = reject
        })
      }
      return Promise.resolve(storedConversation('conversation-2'))
    })
    mocks.getConversationMessages.mockResolvedValue([
      { ...storedAssistantMessage('message-2', []), content: '第二个会话的回答' },
    ])
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation(), { ...storedConversation('conversation-2'), title: '第二个会话' }],
      total: 2,
      page: 1,
      page_size: 30,
    })

    const wrapper = mountChatPage()
    await flushPromises()

    await wrapper.findAll('.sidebar-item')[1].trigger('click')
    await flushPromises()

    rejectSlowRestore({ response: { status: 500 } })
    await flushPromises()

    // 用户已接管：不清空消息、不弹错，URL 保持用户点击的会话而不是失效的 A。
    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.text()).toContain('第二个会话的回答')
    expect(wrapper.find('.sidebar-item.active').text()).toContain('第二个会话')
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: { conversation_id: 'conversation-2' } })
    wrapper.unmount()
  })

  it('drops a pending history switch when the user starts a new conversation', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation()],
      total: 1,
      page: 1,
      page_size: 30,
    })
    let resolveSwitch!: (value: ReturnType<typeof storedConversation>) => void
    mocks.getConversation.mockImplementation(() => new Promise((resolve) => {
      resolveSwitch = resolve
    }))
    mocks.getConversationMessages.mockResolvedValue([storedAssistantMessage('message-1', [])])

    const wrapper = mountChatPage()
    await flushPromises()

    await wrapper.findAll('.sidebar-item')[0].trigger('click')
    await flushPromises()

    expect(wrapper.find('.sidebar-item').classes()).toContain('switching')

    await wrapper.find('.header-icon-button').trigger('click')
    await flushPromises()

    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.find('.sidebar-item').classes()).not.toContain('switching')

    resolveSwitch(storedConversation())
    await flushPromises()

    // 慢到的历史会话响应不得落在用户刚打开的新草稿上。
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('这是历史回答')
    expect(wrapper.findAll('.sidebar-item.active')).toHaveLength(0)
    wrapper.unmount()
  })

  it('clears the URL and enters a new draft when the deep-linked conversation is missing', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink('deleted-conversation')
    mocks.getConversation.mockRejectedValue({ response: { status: 404 } })
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation('conversation-2')],
      total: 1,
      page: 1,
      page_size: 30,
    })
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    expect(mocks.replace).toHaveBeenLastCalledWith({ query: {} })
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.find('.error-message').exists()).toBe(false)
    // 不回退加载其他历史会话。
    expect(mocks.getConversation).toHaveBeenCalledTimes(1)

    await submitQuestion(wrapper, '失效会话后的新问题')
    await flushPromises()

    expect(mocks.streamChat.mock.calls[0][1]).toMatchObject({
      question: '失效会话后的新问题',
      start_new_conversation: true,
      conversation_id: undefined,
    })
    wrapper.unmount()
  })

  it('enters a new draft when the deep-linked conversation belongs to another agent', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mockStoredConversation({ ...storedConversation(), agent_code: 'other-agent' })
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.text()).not.toContain('这是历史回答')
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: {} })

    await submitQuestion(wrapper, '新会话问题')
    await flushPromises()

    expect(mocks.streamChat.mock.calls[0][1]).toMatchObject({
      start_new_conversation: true,
      conversation_id: undefined,
    })
    wrapper.unmount()
  })

  it('enters a new draft and clears the URL after deleting the current conversation', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mockStoredConversation()
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation()],
      total: 1,
      page: 1,
      page_size: 30,
    })
    mocks.deleteConversation.mockResolvedValue(undefined)
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.text()).toContain('这是历史回答')

    await wrapper.find('.sidebar-delete-btn').trigger('click')
    await wrapper.find('.popconfirm-confirm').trigger('click')
    await flushPromises()

    expect(mocks.deleteConversation).toHaveBeenCalledWith('conversation-1')
    expect(mocks.replace).toHaveBeenLastCalledWith({ query: {} })
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.findAll('.sidebar-item')).toHaveLength(0)

    await submitQuestion(wrapper, '删除后的新问题')
    await flushPromises()

    expect(mocks.streamChat.mock.calls[0][1]).toMatchObject({
      start_new_conversation: true,
      conversation_id: undefined,
    })
    wrapper.unmount()
  })

  it('starts a new embed conversation after authentication without restoring the previous one', async () => {
    configureAuthenticatedEmbedSession()
    mocks.listConversations.mockResolvedValue({
      items: [storedConversation()],
      total: 1,
      page: 1,
      page_size: 30,
    })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.embed-welcome').exists()).toBe(true)
    expect(wrapper.findAll('.embed-guide-button')).toHaveLength(5)
    expect(mocks.getConversation).not.toHaveBeenCalled()
    expect(wrapper.findAll('.sidebar-item')).toHaveLength(1)
    // 鉴权成功后仍刷新历史列表，历史会话不因默认新会话而缺失。
    expect(mocks.listConversations).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('does not overwrite local embed messages when the exchange completes', async () => {
    configureAuthenticatedEmbedSession()
    mockStoredConversation()
    mocks.streamChat.mockRejectedValue({ status: 401, message: 'embed session expired' })
    mocks.exchangeEmbedToken.mockResolvedValue({
      authenticated: true,
      expires_in: 3600,
    })
    mocks.randomUUID
      .mockReturnValueOnce('user-message-id')
      .mockReturnValueOnce('assistant-message-id')
      .mockReturnValueOnce('exchange-token-request')
      .mockReturnValue('generated-id')

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '本地新问题')
    await flushPromises()

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:8300',
      data: {
        type: 'AGENTHUB_EMBED_TOKEN',
        request_id: 'exchange-token-request',
        token: makeEmbedToken('kept-jti'),
      },
    }))
    await flushPromises()

    expect(mocks.exchangeEmbedToken).toHaveBeenCalledTimes(1)
    expect(mocks.getConversation).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('本地新问题')
    expect(wrapper.text()).not.toContain('这是历史回答')
    wrapper.unmount()
  })

  it('clears the session and redirects silently when restore is unauthorized', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.currentRoute.value = { meta: {}, query: { conversation_id: 'conversation-1' } }
    mocks.getConversation.mockRejectedValue({ response: { status: 401 } })

    const wrapper = mountChatPage()
    await flushPromises()

    // 历史恢复 401 只清理登录态并跳转，不弹“抱歉，出错了”。
    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(mocks.clearSession).toHaveBeenCalledTimes(1)
    expect(mocks.push).toHaveBeenCalledWith('/login')
    wrapper.unmount()
  })

  it('shows suggested questions under the latest completed answer and sends on click', async () => {
    vi.useFakeTimers()
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.streamChat.mockImplementation(
      async (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({ answer: '回答正文' })
        onEvent({
          event: 'suggested_questions',
          suggested_questions: ['还有别的仓库吗？', '能开发票吗？'],
        })
        onEvent({ event: 'done' })
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '金华有仓库吗？')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    const buttons = wrapper.findAll('.suggested-question-button')
    expect(buttons).toHaveLength(2)
    expect(buttons.map(button => button.text())).toEqual(['还有别的仓库吗？', '能开发票吗？'])

    await buttons[0].trigger('click')
    await flushPromises()

    expect(mocks.streamChat).toHaveBeenCalledTimes(2)
    expect(mocks.streamChat.mock.calls[1][1]).toMatchObject({ question: '还有别的仓库吗？' })
    // 点击建议不预填输入框，走的是现有发送链路。
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })

  it('hides suggested questions while the answer is still streaming', async () => {
    vi.useFakeTimers()
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    let resolveStream!: () => void
    mocks.streamChat.mockImplementation(
      async (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({ answer: '回答正文' })
        onEvent({ event: 'suggested_questions', suggested_questions: ['还有别的仓库吗？'] })
        await new Promise<void>((resolve) => {
          resolveStream = resolve
        })
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '问题')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    expect(wrapper.findAll('.suggested-question-button')).toHaveLength(0)

    resolveStream()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    expect(wrapper.findAll('.suggested-question-button')).toHaveLength(1)
    wrapper.unmount()
  })

  it('hides suggested questions when the answer fails', async () => {
    vi.useFakeTimers()
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.streamChat.mockImplementation(
      async (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({ answer: '回答正文' })
        onEvent({ event: 'suggested_questions', suggested_questions: ['还有别的仓库吗？'] })
        throw { status: 500, message: 'stream failed' }
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '问题')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    expect(wrapper.find('.error-message').exists()).toBe(true)
    expect(wrapper.findAll('.suggested-question-button')).toHaveLength(0)
    wrapper.unmount()
  })

  it('hides previous suggestions when a new send fails before producing output', async () => {
    vi.useFakeTimers()
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mocks.getConversation.mockResolvedValue(storedConversation())
    mocks.getConversationMessages.mockResolvedValue([
      { ...storedAssistantMessage('message-1', []), suggested_questions: ['历史建议问题'] },
    ])
    mocks.streamChat.mockRejectedValue({ status: 500, message: 'stream failed' })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.findAll('.suggested-question-button')).toHaveLength(1)

    await submitQuestion(wrapper, '新问题')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    // 空 assistant 被移除后列表末尾是 user 消息：上一条回答的建议不得重新出现。
    expect(wrapper.find('.error-message').exists()).toBe(true)
    expect(wrapper.findAll('.suggested-question-button')).toHaveLength(0)
    wrapper.unmount()
  })

  it('hides suggested questions when the answer has none', async () => {
    vi.useFakeTimers()
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.streamChat.mockImplementation(
      async (
        _agentCode: string,
        _payload: unknown,
        onEvent: (event: Record<string, unknown>) => void,
      ) => {
        onEvent({ answer: '回答正文' })
        onEvent({ event: 'done' })
      },
    )

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '问题')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    expect(wrapper.findAll('.suggested-question-button')).toHaveLength(0)
    wrapper.unmount()
  })

  it('only shows suggested questions for the latest answer', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mocks.getConversation.mockResolvedValue(storedConversation())
    mocks.getConversationMessages.mockResolvedValue([
      { ...storedAssistantMessage('old-message', []), suggested_questions: ['旧问题'] },
      { ...storedAssistantMessage('new-message', []), suggested_questions: ['新问题'] },
    ])

    const wrapper = mountChatPage()
    await flushPromises()

    const buttons = wrapper.findAll('.suggested-question-button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].text()).toBe('新问题')
    wrapper.unmount()
  })

  it('restores suggested questions from history and sends on click', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mocks.getConversation.mockResolvedValue(storedConversation())
    mocks.getConversationMessages.mockResolvedValue([
      { ...storedAssistantMessage('message-1', []), suggested_questions: ['历史建议问题'] },
    ])
    mocks.streamChat.mockResolvedValue(undefined)

    const wrapper = mountChatPage()
    await flushPromises()

    const buttons = wrapper.findAll('.suggested-question-button')
    expect(buttons).toHaveLength(1)

    await buttons[0].trigger('click')
    await flushPromises()

    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
    expect(mocks.streamChat.mock.calls[0][1]).toMatchObject({
      question: '历史建议问题',
      conversation_id: 'conversation-1',
    })
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })

  it('hides the provider suggestion-step nodes from the visible workflow', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    openDeepLink()
    mocks.getConversation.mockResolvedValue(storedConversation())
    mocks.getConversationMessages.mockResolvedValue([
      storedAssistantMessage('message-1', [
        {
          node_id: 'retrieval-1',
          node_type: 'knowledge-retrieval',
          title: '检索知识库',
          status: 'finished',
          elapsed_time: 0.4,
        },
        { node_id: 'suggest-1', node_type: 'llm', title: '推荐问题生成', status: 'finished' },
        { node_id: 'suggest-2', node_type: 'code', title: '推荐问题生成兜底', status: 'finished' },
      ]),
    ])

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.workflow-count').text()).toBe('1 步')

    await wrapper.find('.workflow-summary').trigger('click')
    await nextTick()

    const stepTitles = wrapper.findAll('.step-title').map(step => step.text())
    expect(stepTitles).toEqual(['检索知识库'])
    wrapper.unmount()
  })
})
