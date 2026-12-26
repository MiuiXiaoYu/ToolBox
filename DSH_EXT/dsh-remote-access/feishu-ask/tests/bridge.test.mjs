import test from 'node:test'
import assert from 'node:assert/strict'
import { FeishuAskBridge } from '../src/bridge.mjs'
import { ANSWER_FIELD, normalizeAskInput } from '../src/card.mjs'
import { FeishuAskError } from '../src/errors.mjs'
import { extractMessageResult } from '../src/lark.mjs'

const ID = 'abcdef0123456789'
const allowed = 'ou_allowed'

function makeBridge() {
  const bridge = new FeishuAskBridge({
    cliPath: 'C:/unused/lark-cli.exe',
    targetOpenId: allowed,
    allowedOpenIds: [allowed],
    defaultTimeoutSeconds: 900,
  })
  bridge._patchCard = async () => {}
  return bridge
}

function addPending(bridge, overrides = {}) {
  const value = normalizeAskInput({
    question: '是否继续？',
    options: [{ label: '继续' }, { label: '停止' }],
  })
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  const pending = {
    requestId: ID,
    input: value,
    card: {},
    messageId: 'om_card_1',
    chatId: 'oc_chat_1',
    createdAt: Date.now(),
    settled: false,
    resolve,
    reject,
    timer: undefined,
    signal: undefined,
    onAbort: undefined,
    ...overrides,
  }
  bridge.pending.set(ID, pending)
  bridge.byMessage.set(pending.messageId, pending)
  return { pending, promise }
}

const callback = (overrides = {}) => ({
  type: 'card.action.trigger',
  host: 'im_message',
  operator_id: allowed,
  message_id: 'om_card_1',
  chat_id: 'oc_chat_1',
  token: 'delayed-token',
  action_tag: 'button',
  action_value: JSON.stringify({ requestId: ID, kind: 'choice', choiceIndex: 0 }),
  form_value: '',
  ...overrides,
})

test('extracts message_id from success envelope and direct responses', () => {
  assert.deepEqual(
    extractMessageResult({ ok: true, data: { message_id: 'om_a', chat_id: 'oc_a' } }),
    { messageId: 'om_a', chatId: 'oc_a', raw: { ok: true, data: { message_id: 'om_a', chat_id: 'oc_a' } } },
  )
  assert.equal(extractMessageResult({ message_id: 'om_b' }).messageId, 'om_b')
  assert.equal(extractMessageResult({ ok: true, data: { data: { message_id: 'om_c' } } }).messageId, 'om_c')
  assert.throws(() => extractMessageResult({ ok: true, data: {} }), { code: 'FEISHU_ASK_SEND_BAD_RESPONSE' })
})

test('accepts a choice callback from the allowed operator exactly once', async () => {
  const bridge = makeBridge()
  const { pending, promise } = addPending(bridge)
  await bridge._handleEvent(callback())
  const answer = await promise
  assert.equal(answer.kind, 'choice')
  assert.equal(answer.value, '继续')
  assert.equal(answer.label, '继续')
  assert.equal(bridge.pending.size, 0)
  assert.equal(bridge.stats.answered, 1)
  assert.equal(bridge.stats.eventsReceived, 1)
  assert.equal(pending.settled, true)
  await bridge._handleEvent(callback({ action_value: JSON.stringify({ requestId: ID, kind: 'choice', choiceIndex: 1 }) }))
  assert.equal(bridge.pending.size, 0)
  assert.equal(bridge.stats.answered, 1)
})

test('ignores callbacks from other users', async () => {
  const bridge = makeBridge()
  const { promise } = addPending(bridge)
  await bridge._handleEvent(callback({ operator_id: 'ou_someone_else' }))
  assert.equal(bridge.pending.size, 1)
  assert.equal(bridge.stats.unauthorizedCallbacks, 1)
  assert.equal(bridge.stats.answered, 0)
  await bridge._handleEvent(callback({ action_value: JSON.stringify({ requestId: ID, kind: 'choice', choiceIndex: 0 }) }))
  assert.equal((await promise).value, '继续')
})

test('accepts form text by message id even without action_value', async () => {
  const bridge = makeBridge()
  const { promise } = addPending(bridge)
  await bridge._handleEvent(callback({
    action_value: '',
    action_name: `ask_submit_${ID}`,
    form_value: JSON.stringify({ [ANSWER_FIELD]: '手动输入的回答' }),
  }))
  const answer = await promise
  assert.equal(answer.kind, 'text')
  assert.equal(answer.value, '手动输入的回答')
  assert.equal(answer.label, undefined)
})

test('malformed or mismatched callbacks do not consume the pending request', async () => {
  const bridge = makeBridge()
  const { pending, promise } = addPending(bridge)
  await bridge._handleEvent(callback({ action_value: '{"requestId":"other","kind":"choice","choiceIndex":0}' }))
  await bridge._handleEvent(callback({ action_value: JSON.stringify({ requestId: ID, kind: 'choice', choiceIndex: 99 }) }))
  assert.equal(pending.settled, false)
  assert.equal(bridge.pending.size, 1)
  await bridge._handleEvent(callback())
  assert.equal((await promise).value, '继续')
})

test('a failed send rejects with a coded error', async () => {
  const bridge = makeBridge()
  const error = new FeishuAskError('FEISHU_ASK_SEND_FAILED', 'send failed')
  bridge._sendCard = async () => { throw error }
  bridge.listenerReady = true
  bridge.child = { exitCode: null }
  const promise = bridge.ask({ question: '测试', timeoutSeconds: 10 })
  await assert.rejects(promise, /send failed/)
  assert.equal(bridge.pending.size, 0)
  assert.equal(bridge.stats.failed, 1)
})
