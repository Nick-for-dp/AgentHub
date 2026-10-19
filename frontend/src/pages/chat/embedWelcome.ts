export interface EmbedGuideQuestion {
  id: string
  text: string
}

export const EMBED_WELCOME_LINES = [
  '您好！我是物产物流的服务顾问，很高兴为您服务。',
  '请问您是否有仓储、运输、供应链等服务的需求吗？',
] as const

export const EMBED_WELCOME_TEXT = EMBED_WELCOME_LINES.join('')

export const EMBED_GUIDE_QUESTIONS: readonly EmbedGuideQuestion[] = [
  { id: 'inventory', text: '我的库存有多少？' },
  { id: 'pre-order', text: '我要预开单' },
  { id: 'outbound-records', text: '我要查出库记录' },
  { id: 'transfer-records', text: '我要查过户记录' },
  { id: 'processing-tasks', text: '我要查加工任务单' },
]
