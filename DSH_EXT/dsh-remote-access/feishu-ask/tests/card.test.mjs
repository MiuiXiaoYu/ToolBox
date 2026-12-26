import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ANSWER_FIELD,
  buildAskCard,
  buildResultCard,
  interpretCallback,
  normalizeAskInput,
  requestIdFromSubmitName,
} from '../src/card.mjs'

const ID = '0123456789abcdef'
const input = () => normalizeAskInput({
  question: '是否继续执行？',
  title: '确认操作',
  detail: '将处理 3 个文件。',
  source: 'DSH',
  options: [
    { label: '继续', description: '继续处理剩余文件。' },
    { label: '停止', description: '保留当前结果。' },
  ],
})

test('normalizes options and defaults', () => {
  const value = input()
  assert.equal(value.title, '确认操作')
  assert.equal(value.options.length, 2)
  assert.equal(value.allowText, true)
  assert.equal(value.timeoutSeconds, 900)
  assert.equal(value.source, 'DSH')
  assert.throws(() => normalizeAskInput({ question: ' ' }), { code: 'FEISHU_ASK_INVALID_REQUEST' })
  assert.throws(() => normalizeAskInput({ question: 'x', options: [{ label: 'A' }, { label: 'A' }] }), { code: 'FEISHU_ASK_INVALID_REQUEST' })
  assert.throws(() => normalizeAskInput({ question: 'x', timeoutSeconds: 2 }), { code: 'FEISHU_ASK_INVALID_REQUEST' })
})

test('manual input is forced on when there are no options', () => {
  const value = normalizeAskInput({ question: '请输入名称', allowText: false })
  assert.equal(value.allowText, true)
  assert.equal(value.options.length, 0)
  assert.equal(buildAskCard(ID, value).body.elements.some(element => element.tag === 'form'), true)
})

test('builds a Card 2.0 prompt with callbacks and a form', () => {
  const value = input()
  const card = buildAskCard(ID, value)
  assert.equal(card.schema, '2.0')
  assert.equal(card.header.template, 'blue')
  assert.match(card.header.subtitle.content, /DSH/)
  assert.equal(card.body.elements[0].tag, 'markdown')
  const buttons = card.body.elements.filter(element => element.tag === 'button')
  assert.deepEqual(buttons.map(button => button.text.content), ['继续', '停止'])
  assert.deepEqual(buttons[0].behaviors[0].value, { requestId: ID, kind: 'choice', choiceIndex: 0 })
  assert.equal(buttons[0].type, 'primary_filled')
  assert.equal(buttons[1].type, 'default')
  const form = card.body.elements.find(element => element.tag === 'form')
  assert.equal(form.name, `ask_form_${ID}`)
  const field = form.elements.find(element => element.tag === 'input')
  assert.equal(field.name, ANSWER_FIELD)
  assert.equal(field.required, true)
  assert.equal(field.max_length, 1000)
  assert.equal(form.elements.find(element => element.tag === 'button').form_action_type, 'submit')
  assert.ok(Buffer.byteLength(JSON.stringify(card)) < 28000)
})

test('supports button-only prompts and form-only primary actions', () => {
  const buttonOnly = buildAskCard(ID, normalizeAskInput({ question: '继续？', options: [{ label: '是' }], allowText: false }))
  assert.equal(buttonOnly.body.elements.some(element => element.tag === 'form'), false)
  const formOnly = buildAskCard(ID, normalizeAskInput({ question: '请输入名称' }))
  const formButton = formOnly.body.elements.find(element => element.tag === 'form').elements.find(element => element.tag === 'button')
  assert.equal(formButton.type, 'primary_filled')
})

test('interprets button callbacks and validates choice indexes', () => {
  const value = input()
  assert.deepEqual(
    interpretCallback({ action_tag: 'button', action_value: JSON.stringify({ kind: 'choice', choiceIndex: 1 }) }, value),
    { kind: 'choice', value: '停止', label: '停止', choiceIndex: 1 },
  )
  assert.equal(interpretCallback({ action_tag: 'button', action_value: '{"kind":"choice","choiceIndex":9}' }, value), undefined)
  assert.equal(interpretCallback({ action_tag: 'button', action_value: '' }, value), undefined)
})

test('interprets form submissions and ignores empty or disallowed text', () => {
  const value = input()
  assert.deepEqual(
    interpretCallback({ action_tag: 'button', action_value: '', form_value: JSON.stringify({ [ANSWER_FIELD]: '  手动回答\n第二行  ' }) }, value),
    { kind: 'text', value: '手动回答\n第二行' },
  )
  assert.equal(interpretCallback({ action_tag: 'button', form_value: JSON.stringify({ [ANSWER_FIELD]: '  ' }) }, value), undefined)
  const noText = normalizeAskInput({ question: '二选一', options: [{ label: 'A' }, { label: 'B' }], allowText: false })
  assert.equal(interpretCallback({ action_tag: 'button', form_value: JSON.stringify({ [ANSWER_FIELD]: 'A' }) }, noText), undefined)
  assert.deepEqual(interpretCallback({ action_tag: 'button', action_value: '{"kind":"choice","choiceIndex":0}' }, noText), { kind: 'choice', value: 'A', label: 'A', choiceIndex: 0 })
})

test('builds answered, expired and failed result cards without interactive controls', () => {
  const value = input()
  const answered = buildResultCard(value, { kind: 'answer', answer: { kind: 'choice', value: '继续', label: '继续' } })
  assert.equal(answered.header.template, 'green')
  assert.match(JSON.stringify(answered), /你的选择/)
  assert.equal(answered.body.elements.some(element => element.tag === 'button' || element.tag === 'form'), false)
  const typed = buildResultCard(value, { kind: 'answer', answer: { kind: 'text', value: '第一行\n第二行' } })
  assert.equal(typed.body.elements.some(element => element.tag === 'markdown' && element.content.includes('第一行')), true)
  const expired = buildResultCard(value, { kind: 'expired' })
  assert.equal(expired.header.template, 'grey')
  assert.match(JSON.stringify(expired), /已过期/)
  const failed = buildResultCard(value, { kind: 'failed' })
  assert.match(JSON.stringify(failed), /已失效/)
})

test('maps form submit button names back to request ids', () => {
  assert.equal(requestIdFromSubmitName(`ask_submit_${ID}`), ID)
  assert.equal(requestIdFromSubmitName('ask_submit_bad'), undefined)
})
