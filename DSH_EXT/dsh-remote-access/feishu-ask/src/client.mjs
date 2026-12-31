import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { API_VERSION, SERVICE_NAME, configPath, readConfig, readLogTail, runDir } from './config.mjs'
import { FeishuAskError } from './errors.mjs'

const CLI_ENTRY = fileURLToPath(new URL('./cli.mjs', import.meta.url))

async function request(config, pathname, { method = 'GET', body, token = false, timeoutMs = 5000, signal } = {}) {
  const headers = { accept: 'application/json' }
  if (token) headers.authorization = `Bearer ${config.localToken}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  return await fetch(`http://${config.host}:${config.port}${pathname}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: combined,
  })
}

export async function getHealth(config = readConfig(), { timeoutMs = 1000 } = {}) {
  try {
    const response = await request(config, '/health', { timeoutMs })
    let data
    try { data = await response.json() } catch { data = undefined }
    return { reachable: true, statusCode: response.status, data }
  } catch {
    return { reachable: false, data: undefined }
  }
}

export async function ensureServer({ config = readConfig(), startupTimeoutMs = 15000 } = {}) {
  let health = await getHealth(config)
  if (health.reachable && health.data?.ok === true && health.data?.service === SERVICE_NAME) return health.data
  if (health.reachable) {
    throw new FeishuAskError('FEISHU_ASK_PORT_IN_USE', `127.0.0.1:${config.port} is already serving another service; change the bridge port in ${configPath()}`)
  }

  fs.mkdirSync(runDir(), { recursive: true })
  const env = { ...process.env, FEISHU_ASK_STATE_DIR: process.env.FEISHU_ASK_STATE_DIR || '' }
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  const child = spawn(process.execPath, [CLI_ENTRY, 'serve'], {
    // Keep the background service out of the installed package directory so
    // Windows does not lock that directory against later plugin upgrades.
    cwd: runDir(),
    env,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  })
  child.on('error', () => {})
  child.unref()

  const deadline = Date.now() + startupTimeoutMs
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 180))
    health = await getHealth(config, { timeoutMs: 800 })
    if (health.reachable && health.data?.ok === true && health.data?.service === SERVICE_NAME) return health.data
    if (health.reachable) {
      throw new FeishuAskError('FEISHU_ASK_PORT_IN_USE', `127.0.0.1:${config.port} is already serving another service`)
    }
  }
  const tail = readLogTail(12)
  throw new FeishuAskError('FEISHU_ASK_START_FAILED', `The local Feishu bridge did not start within ${startupTimeoutMs} ms.${tail ? `\n${tail}` : ''}`)
}

export async function status(config = readConfig()) {
  const health = await getHealth(config)
  if (!health.reachable) return { ok: false, running: false, error: 'Feishu ask bridge is not running' }
  if (health.data?.service !== SERVICE_NAME) return { ok: false, running: false, error: `Port ${config.port} is serving another service` }
  return { running: true, ...health.data }
}

export async function stopServer(config = readConfig()) {
  let response
  try {
    response = await request(config, '/shutdown', { method: 'POST', token: true, timeoutMs: 5000 })
  } catch {
    return { ok: true, stopped: false, note: 'bridge was not running' }
  }
  if (!response.ok) {
    let detail = ''
    try { detail = await response.text() } catch {}
    throw new FeishuAskError('FEISHU_ASK_STOP_FAILED', `The bridge rejected the shutdown request (HTTP ${response.status}): ${detail.slice(0, 500)}`)
  }
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 200))
    const health = await getHealth(config, { timeoutMs: 600 })
    if (!health.reachable) return { ok: true, stopped: true }
  }
  throw new FeishuAskError('FEISHU_ASK_STOP_TIMEOUT', 'The bridge acknowledged shutdown but its port is still open')
}

export async function askFeishu(rawRequest, { signal, startupTimeoutMs = 15000 } = {}) {
  if (signal?.aborted) throw new FeishuAskError('FEISHU_ASK_CANCELLED', 'The Feishu ask was cancelled')
  const config = readConfig()
  await ensureServer({ config, startupTimeoutMs })
  const rawTimeout = rawRequest?.timeoutSeconds ?? rawRequest?.timeout_seconds ?? config.defaultTimeoutSeconds
  const timeoutSeconds = Number.isInteger(rawTimeout) && rawTimeout >= 10 && rawTimeout <= 3600 ? rawTimeout : 3600
  let response
  try {
    response = await request(config, '/ask', {
      method: 'POST',
      token: true,
      body: rawRequest,
      timeoutMs: (timeoutSeconds + 45) * 1000,
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw new FeishuAskError('FEISHU_ASK_CANCELLED', 'The Feishu ask was cancelled')
    if (error?.name === 'TimeoutError') throw new FeishuAskError('FEISHU_ASK_CLIENT_TIMEOUT', 'The local bridge did not answer in time; check its status and log')
    throw new FeishuAskError('FEISHU_ASK_BRIDGE_UNAVAILABLE', `Cannot reach the local Feishu bridge: ${error.message}`)
  }
  let envelope
  try { envelope = await response.json() } catch { envelope = undefined }
  if (!response.ok || envelope?.ok !== true) {
    const info = envelope?.error ?? {}
    throw new FeishuAskError(info.code || `FEISHU_ASK_HTTP_${response.status}`, info.message || `Local Feishu bridge returned HTTP ${response.status}`)
  }
  return envelope.answer
}

export { API_VERSION, SERVICE_NAME }
