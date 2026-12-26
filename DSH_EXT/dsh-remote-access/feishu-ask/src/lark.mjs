import { spawn } from 'node:child_process'
import { FeishuAskError } from './errors.mjs'

export class LarkCliError extends FeishuAskError {
  constructor(code, message, details = {}) {
    super(code, message, details)
    this.name = 'LarkCliError'
  }
}

function parseJsonLoose(text) {
  const value = String(text ?? '').trim()
  if (!value) return undefined
  try {
    return JSON.parse(value)
  } catch {
    // Some CLI paths can print a short prefix before their JSON envelope.
    const start = value.indexOf('{')
    const end = value.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(value.slice(start, end + 1))
      } catch {
        return undefined
      }
    }
    return undefined
  }
}

function describeEnvelopeError(envelope, exitCode, stderr) {
  const error = envelope && typeof envelope === 'object' && envelope.ok === false ? envelope.error : undefined
  if (error && typeof error === 'object') {
    const parts = [error.message || error.type || 'lark-cli request failed']
    if (error.hint) parts.push(String(error.hint))
    if (Array.isArray(error.missing_scopes) && error.missing_scopes.length > 0) {
      parts.push(`missing scopes: ${error.missing_scopes.join(', ')}`)
    }
    return { code: error.subtype || error.type || 'LARK_CLI_ERROR', message: parts.join(' | '), error }
  }
  const fallback = String(stderr || '').trim().split(/\r?\n/).slice(-4).join(' ').slice(0, 1600)
  return { code: 'LARK_CLI_EXIT', message: fallback || `lark-cli exited with code ${String(exitCode)}`, error: undefined }
}

export function unwrapLarkData(envelope) {
  if (envelope && typeof envelope === 'object' && envelope.ok === true && 'data' in envelope) return envelope.data
  return envelope
}

export function extractMessageResult(result) {
  const data = unwrapLarkData(result)
  const nested = data?.data && typeof data.data === 'object' ? data.data : undefined
  const messageId = data?.message_id ?? data?.messageId ?? nested?.message_id ?? nested?.messageId
  const chatId = data?.chat_id ?? data?.chatId ?? nested?.chat_id ?? nested?.chatId
  if (typeof messageId !== 'string' || !messageId) {
    throw new FeishuAskError('FEISHU_ASK_SEND_BAD_RESPONSE', 'lark-cli did not return a message_id for the sent card', {
      responseKeys: data && typeof data === 'object' ? Object.keys(data).slice(0, 20) : [],
    })
  }
  return { messageId, chatId: typeof chatId === 'string' ? chatId : undefined, raw: result }
}

export async function runLark(cliPath, args, { input, timeoutMs = 30000, signal, env, profile } = {}) {
  return await new Promise((resolve, reject) => {
    let settled = false
    let child
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let timer
    let killFallback
    const maxCapture = 2 * 1024 * 1024

    const settle = (fn, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (killFallback) clearTimeout(killFallback)
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      fn(value)
    }
    const onAbort = () => {
      aborted = true
      try { child?.kill() } catch {}
    }

    try {
      const fullArgs = profile ? ['--profile', profile, ...args] : args
      child = spawn(cliPath, fullArgs, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
          LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
          ...env,
        },
      })
    } catch (error) {
      reject(new LarkCliError('LARK_CLI_UNAVAILABLE', `Cannot start lark-cli: ${error.message}`))
      return
    }

    child.stdout.on('data', chunk => { if (stdout.length < maxCapture) stdout += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { if (stderr.length < maxCapture) stderr += chunk.toString('utf8') })
    child.stdin.on('error', () => {})
    child.on('error', error => {
      settle(reject, new LarkCliError('LARK_CLI_UNAVAILABLE', `Cannot start lark-cli at ${cliPath}: ${error.message}`))
    })
    child.on('close', (exitCode, exitSignal) => {
      if (aborted) {
        settle(reject, new FeishuAskError('FEISHU_ASK_CANCELLED', 'The Feishu ask was cancelled'))
        return
      }
      if (timedOut) {
        settle(reject, new LarkCliError('LARK_CLI_TIMEOUT', `lark-cli did not finish within ${timeoutMs} ms`))
        return
      }
      const parsedOut = parseJsonLoose(stdout)
      const parsedErr = parseJsonLoose(stderr)
      const envelope = parsedOut ?? parsedErr
      if (exitCode === 0 && !(envelope && envelope.ok === false)) {
        settle(resolve, envelope ?? stdout.trim())
        return
      }
      const info = describeEnvelopeError(envelope, exitCode, stderr)
      settle(reject, new LarkCliError(info.code, info.message, { exitCode, exitSignal, envelopeError: info.error }))
    })

    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    timer = setTimeout(() => {
      timedOut = true
      try { child.kill() } catch {}
      killFallback = setTimeout(() => settle(reject, new LarkCliError('LARK_CLI_TIMEOUT', `lark-cli did not finish within ${timeoutMs} ms`)), 1500)
    }, timeoutMs)
    timer.unref?.()

    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}
