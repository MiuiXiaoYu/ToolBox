import { FeishuAskError } from './errors.mjs'

export const MAX_CARD_BYTES = 28000
export const DEFAULT_TITLE = '需要你的回复'
export const ANSWER_FIELD = 'response_text'
export const FORM_PREFIX = 'ask_form_'
export const SUBMIT_PREFIX = 'ask_submit_'

function bad(message) {
  throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', message)
}

function optionalString(value, name, max) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') bad(`${name} must be a string`)
  const text = value.trim()
  if (text.length > max) bad(`${name} must be at most ${max} characters`)
  return text || undefined
}

export function normalizeAskInput(raw, defaults = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) bad('The ask request must be a JSON object')
  const question = optionalString(raw.question, 'question', 2000)
  if (!question) bad('question is required')
  const title = optionalString(raw.title, 'title', 80) ?? defaults.title ?? DEFAULT_TITLE
  const detail = optionalString(raw.detail, 'detail', 4000)
  const source = optionalString(raw.source, 'source', 80) ?? defaults.source

  const rawOptions = raw.options === undefined || raw.options === null ? [] : raw.options
  if (!Array.isArray(rawOptions)) bad('options must be an array')
  if (rawOptions.length > 5) bad('options supports at most 5 choices')
  const seen = new Set()
  const options = rawOptions.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) bad(`options[${index}] must be an object`)
    const label = optionalString(entry.label, `options[${index}].label`, 80)
    if (!label) bad(`options[${index}].label is required`)
    if (seen.has(label)) bad(`options[${index}].label must be unique`)
    seen.add(label)
    const description = optionalString(entry.description, `options[${index}].description`, 300)
    return { label, ...(description ? { description } : {}) }
  })

  const requestedAllowText = raw.allowText ?? raw.allow_text ?? defaults.allowText ?? true
  if (typeof requestedAllowText !== 'boolean') bad('allowText must be a boolean')
  const allowText = options.length === 0 ? true : requestedAllowText
  const timeoutSeconds = raw.timeoutSeconds ?? raw.timeout_seconds ?? defaults.timeoutSeconds ?? 900
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > 3600) {
    bad('timeoutSeconds must be an integer from 10 to 3600')
  }
  return { question, title, detail, source, options, allowText, timeoutSeconds }
}

function checkCardSize(card) {
  const bytes = Buffer.byteLength(JSON.stringify(card), 'utf8')
  if (bytes > MAX_CARD_BYTES) bad(`The generated card is too large (${bytes} bytes; limit ${MAX_CARD_BYTES})`)
}

function header(title, subtitle, template, iconToken = 'myai_colorful') {
  return {
    title: { tag: 'plain_text', content: title },
    ...(subtitle ? { subtitle: { tag: 'plain_text', content: subtitle } } : {}),
    template,
    icon: { tag: 'standard_icon', token: iconToken },
  }
}

function baseConfig(summary) {
  return {
    update_multi: true,
    width_mode: 'default',
    ...(summary ? { summary: { content: String(summary).slice(0, 120) } } : {}),
  }
}

function escapeInlineMarkdown(value) {
  return String(value).replace(/([\\`*_{}\[\]()#+\-.!|>~])/g, '\\$1')
}

function textBlock(value) {
  return `\`\`\`text\n${String(value).replace(/```/g, '`\u200b``')}\n\`\`\``
}

export function buildAskCard(requestId, input) {
  if (typeof requestId !== 'string' || !/^[a-f0-9]{12,32}$/.test(requestId)) bad('Internal request id is invalid')
  const subtitle = input.source ? `${input.source} · 等待回复` : '等待回复'
  const elements = [{
    tag: 'markdown',
    content: input.question + (input.detail ? `\n\n${input.detail}` : ''),
  }]

  if (input.options.length > 0) {
    const withDescriptions = input.options.filter(option => option.description)
    if (withDescriptions.length > 0) {
      elements.push({
        tag: 'markdown',
        content: input.options.map((option, index) => `**${index + 1}. ${escapeInlineMarkdown(option.label)}**${option.description ? `\n${option.description}` : ''}`).join('\n\n'),
      })
    }
    input.options.forEach((option, index) => {
      elements.push({
        tag: 'button',
        text: { tag: 'plain_text', content: option.label },
        type: index === 0 ? 'primary_filled' : 'default',
        width: 'fill',
        behaviors: [{
          type: 'callback',
          value: { requestId, kind: 'choice', choiceIndex: index },
        }],
      })
    })
  }

  if (input.allowText) {
    const submitIsPrimary = input.options.length === 0
    elements.push({
      tag: 'form',
      name: `${FORM_PREFIX}${requestId}`,
      elements: [
        {
          tag: 'input',
          name: ANSWER_FIELD,
          required: true,
          placeholder: { tag: 'plain_text', content: '输入你的回答' },
          label: { tag: 'plain_text', content: input.options.length > 0 ? '也可以手动输入回答' : '你的回答' },
          input_type: 'multiline_text',
          rows: 2,
          auto_resize: true,
          max_length: 1000,
        },
        {
          tag: 'button',
          name: `${SUBMIT_PREFIX}${requestId}`,
          text: { tag: 'plain_text', content: '提交回答' },
          type: submitIsPrimary ? 'primary_filled' : 'default',
          width: 'fill',
          form_action_type: 'submit',
        },
      ],
    })
  }

  const card = {
    schema: '2.0',
    config: baseConfig(`需要你回复：${input.title}`),
    header: header(input.title, subtitle, 'blue'),
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', elements },
  }
  checkCardSize(card)
  return card
}

export function buildResultCard(input, outcome) {
  const templateByState = { answered: 'green', expired: 'grey', cancelled: 'grey', failed: 'grey' }
  const state = outcome.kind === 'answer' ? 'answered' : outcome.kind
  const labelByState = { answered: '已回答', expired: '已过期', cancelled: '已取消', failed: '已失效' }
  const template = templateByState[state] ?? 'grey'
  const label = labelByState[state] ?? '已结束'
  const subtitle = input.source ? `${input.source} · ${label}` : label
  const elements = [{
    tag: 'markdown',
    content: input.question + (input.detail ? `\n\n${input.detail}` : ''),
  }]

  if (state === 'answered') {
    const answer = outcome.answer
    if (answer.kind === 'choice') {
      elements.push({ tag: 'markdown', content: `**你的选择**\n\n${escapeInlineMarkdown(answer.label ?? answer.value)}` })
    } else {
      elements.push({ tag: 'markdown', content: `**你的回答**\n\n${textBlock(answer.value)}` })
    }
    elements.push({ tag: 'markdown', content: '已收到回复，本地任务将继续执行。' })
  } else if (state === 'expired') {
    elements.push({ tag: 'markdown', content: '这次提问已过期，不再接受回答。请回到本地任务重新发起。' })
  } else if (state === 'cancelled') {
    elements.push({ tag: 'markdown', content: '这次提问已取消，不再接受回答。' })
  } else {
    elements.push({ tag: 'markdown', content: '这次提问已失效，不再接受回答。请检查飞书监听状态后重新发起。' })
  }

  const card = {
    schema: '2.0',
    config: baseConfig(`${input.title} · ${label}`),
    header: header(input.title, subtitle, template),
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', elements },
  }
  checkCardSize(card)
  return card
}

function asObject(value) {
  if (value && typeof value === 'object') return value
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Interpret the payload of one card.action.trigger event. This function does
 * not authorize the operator; the bridge does that before calling it.
 * Returns an answer draft ({kind, value, label?, choiceIndex?}) or undefined.
 */
export function interpretCallback(event, input) {
  if (!event || typeof event !== 'object') return undefined
  if (event.action_tag !== 'button' && event.action_tag !== undefined) return undefined

  const form = asObject(event.form_value)
  if (form && typeof form[ANSWER_FIELD] === 'string') {
    if (!input.allowText) return undefined
    const value = form[ANSWER_FIELD].trim()
    if (!value) return undefined
    return { kind: 'text', value }
  }

  const action = asObject(event.action_value)
  if (!action || action.kind !== 'choice' || !Number.isInteger(action.choiceIndex)) return undefined
  if (input.options.length === 0) return undefined
  const option = input.options[action.choiceIndex]
  if (!option) return undefined
  return { kind: 'choice', value: option.label, label: option.label, choiceIndex: action.choiceIndex }
}

export function requestIdFromSubmitName(actionName) {
  if (typeof actionName !== 'string' || !actionName.startsWith(SUBMIT_PREFIX)) return undefined
  const value = actionName.slice(SUBMIT_PREFIX.length)
  return /^[a-f0-9]{12,32}$/.test(value) ? value : undefined
}
