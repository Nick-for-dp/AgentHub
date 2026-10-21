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
  getCurrentConversation: vi.fn(),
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
  getCurrentConversation: mocks.getCurrentConversation,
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
      @keydown.enter="$emit('press-enter')"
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
    setWindowWidth(1280)
    mocks.randomUUID.mockImplementation(() => `generated-${++uuidSequence}`)
    mocks.currentRoute.value = { meta: {}, query: {} }
    mocks.authState.currentUser = null
    mocks.authState.isLoggedIn = false
    mocks.ensureFreshSessionForChat.mockResolvedValue(true)
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: null,
      messages: [],
    })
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

  it('disables guide questions while restoring the embed conversation', async () => {
    configureAuthenticatedEmbedSession()
    let resolveCurrentConversation!: (value: {
      conversation: null
      messages: []
    }) => void
    mocks.getCurrentConversation.mockImplementation(() => new Promise((resolve) => {
      resolveCurrentConversation = resolve
    }))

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

    resolveCurrentConversation({ conversation: null, messages: [] })
    await flushPromises()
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

  it('keeps a new conversation local until the first message is sent', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: storedConversation(),
      messages: [storedAssistantMessage('message-1', [])],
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
    expect(mocks.listConversations.mock.calls.length).toBeGreaterThan(listCallsBeforeNew)

    await submitQuestion(wrapper, '后续问题')
    await flushPromises()

    const secondPayload = mocks.streamChat.mock.calls[1][1] as Record<string, unknown>
    expect(secondPayload.conversation_id).toBe('new-conversation')
    expect(secondPayload.start_new_conversation).toBeUndefined()
    wrapper.unmount()
  })

  it('silently falls back to an empty conversation when initial restore fails', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.getCurrentConversation.mockRejectedValue({ response: { status: 500 } })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps auxiliary history failures silent', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: storedConversation(),
      messages: [storedAssistantMessage('message-1', [])],
    })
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
    mocks.getConversation.mockRejectedValue({ response: { status: 500 } })
    mocks.deleteConversation.mockRejectedValue({ response: { status: 500 } })

    const wrapper = mountChatPage()
    await flushPromises()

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

  it('ignores a stale restore 401 after a new embed exchange completes', async () => {
    configureAuthenticatedEmbedSession()
    let rejectOldRestore!: (reason: unknown) => void
    mocks.getCurrentConversation
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectOldRestore = reject
      }))
      .mockResolvedValueOnce({
        conversation: storedConversation('new-conversation'),
        messages: [storedAssistantMessage('new-message', [])],
      })
    mocks.streamChat.mockRejectedValue({ status: 401, message: 'old cookie expired' })
    mocks.exchangeEmbedToken.mockResolvedValue({
      authenticated: true,
      expires_in: 3600,
    })
    mocks.randomUUID
      .mockReturnValueOnce('user-message-id')
      .mockReturnValueOnce('assistant-message-id')
      .mockReturnValueOnce('token-request-id')
      .mockReturnValue('generated-id')

    const wrapper = mountChatPage()
    await flushPromises()
    await submitQuestion(wrapper, '恢复期间发送')
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:8300',
      data: {
        type: 'AGENTHUB_EMBED_TOKEN',
        request_id: 'token-request-id',
        token: makeEmbedToken('fresh-jti'),
      },
    }))
    await flushPromises()

    expect(mocks.exchangeEmbedToken).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('这是历史回答')

    rejectOldRestore({ response: { status: 401 } })
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.text()).toContain('这是历史回答')
    wrapper.unmount()
  })

  it('replaces a pending embed restore with the exchange generation and restores history once', async () => {
    configureAuthenticatedEmbedSession()
    let rejectOldRestore!: (reason: unknown) => void
    mocks.getCurrentConversation
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectOldRestore = reject
      }))
      .mockResolvedValueOnce({
        conversation: storedConversation('fresh-conversation'),
        messages: [storedAssistantMessage('fresh-message', [])],
      })
    mocks.streamChat.mockRejectedValue({ status: 401, message: 'old cookie expired' })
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
    await submitQuestion(wrapper, '恢复期间发送')
    await flushPromises()

    const uuidCallsBeforeExchange = mocks.randomUUID.mock.calls.length
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:8300',
      data: {
        type: 'AGENTHUB_EMBED_TOKEN',
        request_id: 'exchange-token-request',
        token: makeEmbedToken('replacement-jti'),
      },
    }))
    await flushPromises()

    expect(mocks.exchangeEmbedToken).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('这是历史回答')
    expect((wrapper.find('.header-icon-button').element as HTMLButtonElement).disabled).toBe(false)

    rejectOldRestore({ response: { status: 401 } })
    await flushPromises()

    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.text()).toContain('这是历史回答')
    expect((wrapper.find('.header-icon-button').element as HTMLButtonElement).disabled).toBe(false)
    expect(mocks.randomUUID.mock.calls.length).toBe(uuidCallsBeforeExchange)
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
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: storedConversation(),
      messages: [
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
      ],
    })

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
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: storedConversation(),
      messages: [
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
      ],
    })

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

  it('falls back to the current conversation when the URL conversation is missing', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.currentRoute.value = { meta: {}, query: { conversation_id: 'deleted-conversation' } }
    mocks.getConversation.mockRejectedValue({ response: { status: 404 } })
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: storedConversation('conversation-2'),
      messages: [storedAssistantMessage('message-1', [])],
    })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(mocks.getConversationMessages).not.toHaveBeenCalled()
    expect(mocks.replace).toHaveBeenCalledWith({ query: {} })
    expect(mocks.getCurrentConversation).toHaveBeenCalledWith('qa')
    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.text()).toContain('这是历史回答')
    wrapper.unmount()
  })

  it('enters the empty conversation state when no fallback conversation exists', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.currentRoute.value = { meta: {}, query: { conversation_id: 'deleted-conversation' } }
    mocks.getConversation.mockRejectedValue({ response: { status: 404 } })
    mocks.getCurrentConversation.mockResolvedValue({
      conversation: null,
      messages: [],
    })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(mocks.replace).toHaveBeenCalledWith({ query: {} })
    expect(wrapper.find('.welcome-banner').exists()).toBe(true)
    expect(wrapper.find('.error-message').exists()).toBe(false)
    wrapper.unmount()
  })

  it('clears the session and redirects when restore is unauthorized', async () => {
    mocks.authState.currentUser = { name: '测试用户' }
    mocks.authState.isLoggedIn = true
    mocks.currentRoute.value = { meta: {}, query: { conversation_id: 'conversation-1' } }
    mocks.getConversation.mockRejectedValue({ response: { status: 401 } })

    const wrapper = mountChatPage()
    await flushPromises()

    expect(wrapper.find('.error-message').text()).toBe('抱歉，出错了')
    expect(mocks.clearSession).toHaveBeenCalledTimes(1)
    expect(mocks.push).toHaveBeenCalledWith('/login')
    wrapper.unmount()
  })
})
