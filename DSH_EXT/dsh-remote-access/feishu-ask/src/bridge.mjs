import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import readline from 'node:readline'
import { buildAskCard, buildResultCard, interpretCallback, normalizeAskInput, requestIdFromSubmitName } from './card.mjs'
import { FeishuAskError } from './errors.mjs'
import { extractMessageResult, runLark } from './lark.mjs'

const EVENT_KEY = 'card.action.trigger'
const READY_MARKER = `[event] ready event_key=${EVENT_KEY}`
const RECENT_RETENTION_MS = 15 * 60 * 1000

function safeJsonObject(value) {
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
 * Owns the single long-lived card.action.trigger consumer and all pending asks.
 * Keep one bridge per Feishu app account: the event key is single-consumer.
 */
export class FeishuAskBridge {
  constructor(config, { log = () => {}, defaults = {} } = {}) {
    this.config = config
    this.log = log
    this.defaults = defaults
    this.child = null
    this.listenerReady = false
    this.stopping = false
    this._starting = null
    this.pending = new Map()
    this.byMessage = new Map()
    this.recent = new Map()
    this.stats = {
      startedAt: new Date().toISOString(),
      eventsReceived: 0,
      unmatchedCallbacks: 0,
      unauthorizedCallbacks: 0,
      malformedCallbacks: 0,
      answered: 0,
      timedOut: 0,
      cancelled: 0,
      failed: 0,
      cardUpdateFailures: 0,
      lastEventAt: null,
      lastAnswerAt: null,
    }
  }

  isReady() {
    return this.listenerReady && this.child !== null && this.child.exitCode === null
  }

  publicStatus() {
    return {
      listenerReady: this.isReady(),
      pending: this.pending.size,
      stats: { ...this.stats },
    }
  }

  async start() {
    if (this.stopping) throw new FeishuAskError('FEISHU_ASK_STOPPING', 'The Feishu bridge is stopping')
    if (this.isReady()) return
    if (this._starting) return await this._starting
    this._starting = this._startListener().finally(() => { this._starting = null })
    await this._starting
  }

  _startListener() {
    if (!fs.existsSync(this.config.cliPath)) {
      throw new FeishuAskError('FEISHU_ASK_CLI_MISSING', `Cannot find lark-cli at ${this.config.cliPath}. Update cliPath with "init --force".`)
    }
    this.log('info', 'starting lark-cli card callback consumer')
    const consumerArgs = this.config.larkProfile
      ? ['--profile', this.config.larkProfile, 'event', 'consume', EVENT_KEY, '--as', 'bot']
      : ['event', 'consume', EVENT_KEY, '--as', 'bot']
    const child = spawn(this.config.cliPath, consumerArgs, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
        LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
      },
    })
    this.child = child
    this.listenerReady = false

    return new Promise((resolve, reject) => {
      let ready = false
      let stderrTail = []
      let startupTimer
      let stdoutReader
      let stderrReader

      const failStart = error => {
        if (ready) return
        ready = true
        clearTimeout(startupTimer)
        if (this.child === child) { this.child = null; this.listenerReady = false }
        reject(error)
      }

      stdoutReader = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
      stdoutReader.on('line', line => {
        if (!line.trim()) return
        let event
        try {
          event = JSON.parse(line)
        } catch {
          this.log('warn', 'ignored non-JSON line from lark-cli event consumer')
          return
        }
        this._handleEvent(event).catch(error => {
          this.log('error', 'failed to handle Feishu card callback', { error: String(error?.message ?? error) })
        })
      })

      stderrReader = readline.createInterface({ input: child.stderr, crlfDelay: Infinity })
      stderrReader.on('line', line => {
        if (stderrTail.length >= 60) stderrTail.shift()
        stderrTail.push(line)
        if (!ready && line.includes(READY_MARKER)) {
          ready = true
          clearTimeout(startupTimer)
          this.listenerReady = true
          this.log('info', 'lark-cli card callback consumer is ready')
          resolve()
        }
      })

      child.once('error', error => {
        const wrapped = new FeishuAskError('FEISHU_ASK_LISTENER_FAILED', `Cannot start the Feishu callback listener: ${error.message}`)
        failStart(wrapped)
        this.log('error', 'callback consumer process error', { error: error.message })
        this._handleListenerGone(child)
      })

      child.once('close', (code, signal) => {
        if (!ready) {
          const tail = stderrTail.filter(Boolean).slice(-8).join(' | ').slice(0, 1800)
          failStart(new FeishuAskError('FEISHU_ASK_LISTENER_FAILED', `Feishu callback listener exited before becoming ready (code ${String(code)}${signal ? `, signal ${signal}` : ''}). ${tail}`))
        }
        this.log(code === 0 || this.stopping ? 'info' : 'warn', 'callback consumer exited', { code, signal: signal ?? null })
        this._handleListenerGone(child)
      })

      startupTimer = setTimeout(() => {
        failStart(new FeishuAskError('FEISHU_ASK_LISTENER_TIMEOUT', 'Timed out waiting for lark-cli card callback listener to become ready'))
        try { child.stdin.end() } catch {}
        try { child.kill() } catch {}
      }, 20000)
      startupTimer.unref?.()
    })
  }

  _handleListenerGone(child) {
    if (this.child !== child) return
    this.child = null
    this.listenerReady = false
    if (this.stopping) return
    const error = new FeishuAskError('FEISHU_ASK_LISTENER_EXITED', 'The Feishu callback listener stopped unexpectedly; the question was not answered')
    for (const p of [...this.pending.values()]) void this._settle(p, { kind: 'failed', error })
  }

  async _handleEvent(event) {
    if (!event || (event.type !== EVENT_KEY && event.event_type !== EVENT_KEY)) return
    this.stats.eventsReceived++
    this.stats.lastEventAt = new Date().toISOString()
    if (event.host && event.host !== 'im_message') return
    if (typeof event.operator_id !== 'string' || !this.config.allowedOpenIds.includes(event.operator_id)) {
      this.stats.unauthorizedCallbacks++
      this.log('warn', 'ignored Feishu card callback from an unauthorized operator')
      return
    }

    const action = safeJsonObject(event.action_value)
    const eventMessageId = typeof event.message_id === 'string' ? event.message_id : undefined
    let pending = action?.requestId ? this.pending.get(action.requestId) : undefined
    if (!pending && eventMessageId) pending = this.byMessage.get(eventMessageId)
    if (!pending) {
      if (action?.requestId && this.recent.has(action.requestId)) return
      if (eventMessageId) {
        for (const item of this.recent.values()) if (item.pending?.messageId === eventMessageId) return
      }
      this.stats.unmatchedCallbacks++
      this.log('info', 'ignored Feishu card callback that does not match a pending question')
      return
    }
    if (pending.settled) return
    if (action?.requestId && action.requestId !== pending.requestId) return
    if (!pending.messageId && eventMessageId) pending.messageId = eventMessageId
    if (!pending.chatId && typeof event.chat_id === 'string') pending.chatId = event.chat_id
    if (typeof event.token === 'string') pending.callbackToken = event.token

    const answerDraft = interpretCallback(event, pending.input)
    if (!answerDraft) {
      // The same pending card can receive non-answer component events (for
      // example an input change) or malformed data. Ignore them without settling.
      if (event.action_tag === 'button' || event.form_value) {
        this.stats.malformedCallbacks++
        this.log('warn', 'ignored malformed Feishu card callback', { requestId: pending.requestId, actionTag: event.action_tag })
      }
      return
    }
    this.stats.answered++
    this.stats.lastAnswerAt = new Date().toISOString()
    const answer = {
      kind: answerDraft.kind,
      value: answerDraft.value,
      ...(answerDraft.label !== undefined ? { label: answerDraft.label } : {}),
      ...(answerDraft.choiceIndex !== undefined ? { choiceIndex: answerDraft.choiceIndex } : {}),
      answeredAt: new Date().toISOString(),
    }
    this.log('info', 'accepted Feishu card answer', { requestId: pending.requestId, kind: answerDraft.kind })
    await this._settle(pending, { kind: 'answer', answer })
  }

  async _sendCard(requestId, input, card) {
    try {
      const result = await runLark(this.config.cliPath, [
        'im', '+messages-send',
        '--user-id', this.config.targetOpenId,
        '--msg-type', 'interactive',
        '--content', JSON.stringify(card),
        '--as', 'bot',
        '--idempotency-key', `feishu-ask-${requestId}`,
        '--json',
      ], { timeoutMs: 25000, profile: this.config.larkProfile })
      return extractMessageResult(result)
    } catch (error) {
      throw new FeishuAskError('FEISHU_ASK_SEND_FAILED', `Could not send the Feishu card: ${error.message}`, {
        larkCode: error.code,
        cause: String(error.message ?? error),
      })
    }
  }

  async _patchCard(pending, card) {
    const body = JSON.stringify({ content: JSON.stringify(card) })
    try {
      await runLark(this.config.cliPath, [
        'im', 'messages', 'patch',
        '--message-id', pending.messageId,
        '--data', body,
        '--as', 'bot',
        '--json',
      ], { timeoutMs: 15000, profile: this.config.larkProfile })
    } catch (firstError) {
      if (!pending.callbackToken) throw firstError
      // Fallback for apps that allow interactive-card update but not message patch.
      await runLark(this.config.cliPath, [
        'api', 'POST', '/open-apis/interactive/v1/card/update',
        '--as', 'bot',
        '--data', JSON.stringify({ token: pending.callbackToken, card }),
        '--json',
      ], { timeoutMs: 15000, profile: this.config.larkProfile })
    }
  }

  async _settle(pending, outcome) {
    if (pending.settled) return
    pending.settled = true
    clearTimeout(pending.timer)
    if (pending.signal && pending.onAbort) pending.signal.removeEventListener('abort', pending.onAbort)
    this.pending.delete(pending.requestId)
    if (pending.messageId) this.byMessage.delete(pending.messageId)

    let state = outcome.kind
    if (outcome.kind === 'timeout') {
      state = 'expired'
      this.stats.timedOut++
    } else if (outcome.kind === 'cancelled') {
      this.stats.cancelled++
    } else if (outcome.kind === 'failed') {
      this.stats.failed++
    }
    const recent = { pending, outcome, state, settledAt: Date.now() }
    this.recent.set(pending.requestId, recent)
    this._pruneRecent()

    if (pending.messageId) {
      let sent = false
      try {
        const resultCard = buildResultCard(pending.input, outcome)
        await this._patchCard(pending, resultCard)
        sent = true
      } catch (error) {
        this.stats.cardUpdateFailures++
        this.log('warn', 'could not update the answered Feishu card', { requestId: pending.requestId, error: String(error?.message ?? error).slice(0, 500) })
      }
      recent.cardUpdated = sent
    }

    if (outcome.kind === 'answer') pending.resolve(outcome.answer)
    else if (outcome.kind === 'timeout') pending.reject(new FeishuAskError('FEISHU_ASK_TIMEOUT', `No Feishu answer arrived within ${pending.input.timeoutSeconds} seconds; the question expired and is not approval`, {}))
    else if (outcome.kind === 'cancelled') pending.reject(new FeishuAskError('FEISHU_ASK_CANCELLED', 'The question was cancelled before a Feishu answer arrived'))
    else pending.reject(outcome.error ?? new FeishuAskError('FEISHU_ASK_FAILED', 'The Feishu question failed'))
  }

  _pruneRecent() {
    const cutoff = Date.now() - RECENT_RETENTION_MS
    for (const [requestId, value] of this.recent) if (value.settledAt < cutoff) this.recent.delete(requestId)
  }

  async ask(raw, { signal } = {}) {
    const input = normalizeAskInput(raw, this.defaults)
    if (signal?.aborted) throw new FeishuAskError('FEISHU_ASK_CANCELLED', 'The question was cancelled before it was sent')
    await this.start()
    if (this.stopping) throw new FeishuAskError('FEISHU_ASK_STOPPING', 'The Feishu bridge is stopping')
    const requestId = randomBytes(8).toString('hex')
    const card = buildAskCard(requestId, input)

    const promise = new Promise((resolve, reject) => {
      const pending = {
        requestId,
        input,
        card,
        messageId: undefined,
        chatId: undefined,
        callbackToken: undefined,
        createdAt: Date.now(),
        settled: false,
        resolve,
        reject,
        signal,
        onAbort: undefined,
        timer: undefined,
      }
      pending.timer = setTimeout(() => {
        void this._settle(pending, { kind: 'timeout' })
      }, input.timeoutSeconds * 1000)
      pending.onAbort = () => { void this._settle(pending, { kind: 'cancelled' }) }
      if (signal) signal.addEventListener('abort', pending.onAbort, { once: true })
      this.pending.set(requestId, pending)
    })

    this._sendCard(requestId, input, card).then(result => {
      const pending = this.pending.get(requestId)
      if (pending) {
        pending.messageId = result.messageId
        pending.chatId = result.chatId
        this.byMessage.set(result.messageId, pending)
        this.log('info', 'sent Feishu question card', { requestId, messageId: result.messageId })
        return
      }
      // Abort/timeout can race with the send. If the card is delivered later,
      // still update it so no stale interactive buttons remain.
      const recent = this.recent.get(requestId)
      if (recent && !recent.cardUpdated) {
        recent.pending.messageId = result.messageId
        recent.pending.chatId = result.chatId
        buildResultCard(recent.pending.input, recent.outcome)
        this._patchCard(recent.pending, buildResultCard(recent.pending.input, recent.outcome)).then(() => { recent.cardUpdated = true }).catch(error => {
          this.stats.cardUpdateFailures++
          this.log('warn', 'could not mark a late-delivered card as closed', { requestId, error: String(error?.message ?? error).slice(0, 500) })
        })
      }
    }).catch(error => {
      const pending = this.pending.get(requestId)
      if (pending) {
        this.log('error', 'failed to send Feishu question card', { requestId, error: String(error?.message ?? error).slice(0, 500) })
        void this._settle(pending, { kind: 'failed', error })
      }
    })

    return await promise
  }

  async stop() {
    if (this.stopping) return
    this.stopping = true
    const pending = [...this.pending.values()]
    await Promise.allSettled(pending.map(p => this._settle(p, { kind: 'cancelled' })))
    const child = this.child
    if (!child || child.exitCode !== null) {
      this.child = null
      this.listenerReady = false
      this.stopping = false
      return
    }
    await new Promise(resolve => {
      let finished = false
      const done = () => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        resolve()
      }
      child.once('close', done)
      try { child.stdin.end() } catch { done() }
      const timer = setTimeout(() => {
        try { child.kill() } catch {}
        done()
      }, 5000)
      timer.unref?.()
    })
    if (this.child === child) this.child = null
    this.listenerReady = false
    this.stopping = false
    this.log('info', 'Feishu ask bridge stopped')
  }
}

export { requestIdFromSubmitName }
