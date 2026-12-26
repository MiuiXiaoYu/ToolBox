#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FeishuAskBridge } from './bridge.mjs'
import { askFeishu, ensureServer, getHealth, status, stopServer } from './client.mjs'
import { API_VERSION, PACKAGE_ROOT, SERVICE_NAME, appendLog, configPath, createConfig, defaultCliPath, logPath, pidPath, readConfig, readLogTail, runDir, writeConfig } from './config.mjs'
import { FeishuAskError } from './errors.mjs'
import { runLark } from './lark.mjs'
import { createAskServer } from './server.mjs'

const VALUE_FLAGS = new Set(['port', 'cli-path', 'lark-profile', 'timeout', 'question', 'title', 'detail', 'option', 'input', 'json', 'source'])
const BOOLEAN_FLAGS = new Set(['force', 'allow-text', 'no-text', 'help'])
const USAGE = `Usage:
  feishu-ask init [--port 17890] [--timeout 900] [--cli-path <lark-cli>] [--lark-profile <name>] [--force]
  feishu-ask start
  feishu-ask serve
  feishu-ask ask --question "..." [--title "..."] [--detail "..."] [--option "A" --option "B"]
                     [--no-text] [--timeout 900] [--source "My project"]
  feishu-ask ask --json '{"question":"...","options":[{"label":"A","description":"..."}]}'
  feishu-ask status
  feishu-ask stop

Local project HTTP API (loopback only):
  GET  http://127.0.0.1:<port>/health
  POST http://127.0.0.1:<port>/ask       Authorization: Bearer <localToken from runtime config.json>
  POST http://127.0.0.1:<port>/shutdown  Authorization: Bearer <localToken from runtime config.json>
`

function parseFlags(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (!token.startsWith('--')) { positional.push(token); continue }
    const equals = token.indexOf('=')
    const name = token.slice(2, equals === -1 ? undefined : equals)
    if (BOOLEAN_FLAGS.has(name)) {
      flags[name] = equals === -1 ? true : token.slice(equals + 1) !== 'false'
      continue
    }
    if (!VALUE_FLAGS.has(name)) throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', `Unknown option --${name}`)
    let value
    if (equals !== -1) value = token.slice(equals + 1)
    else {
      value = argv[++i]
      if (value === undefined || value.startsWith('--')) throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', `--${name} requires a value`)
    }
    if (name === 'option') {
      flags.option ??= []
      flags.option.push(value)
    } else {
      flags[name] = value
    }
  }
  return { positional, flags }
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function parseInteger(value, name) {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', `--${name} must be an integer`)
  return Number(value)
}

function exitCodeFor(error) {
  if (error?.code === 'FEISHU_ASK_INVALID_REQUEST' || error?.code === 'FEISHU_ASK_NOT_CONFIGURED' || error?.code === 'FEISHU_ASK_INVALID_PORT' || error?.code === 'FEISHU_ASK_INVALID_TIMEOUT') return 2
  if (error?.code === 'FEISHU_ASK_TIMEOUT') return 4
  if (error?.code === 'FEISHU_ASK_CANCELLED') return 130
  return 1
}

function writeStdout(value) { process.stdout.write(value) }
function writeStderr(value) { process.stderr.write(value) }

async function cmdInit(flags) {
  const existing = (() => { try { return readConfig() } catch { return undefined } })()
  if (existing && !flags.force) {
    printJson({ ok: true, alreadyConfigured: true, configPath: configPath(), port: existing.port })
    return
  }
  const cliPath = path.resolve(flags['cli-path'] || existing?.cliPath || defaultCliPath())
  if (!fs.existsSync(cliPath)) throw new FeishuAskError('FEISHU_ASK_CLI_MISSING', `lark-cli not found at ${cliPath}; pass --cli-path`)
  const larkProfile = flags['lark-profile'] || existing?.larkProfile || undefined
  const auth = await runLark(cliPath, ['auth', 'status', '--json', '--verify'], { timeoutMs: 30000, profile: larkProfile })
  const user = auth?.identities?.user
  const bot = auth?.identities?.bot
  if (!auth?.verified || user?.status !== 'ready' || !user?.openId) {
    throw new FeishuAskError('FEISHU_ASK_NOT_CONNECTED', `The user identity for this lark-cli profile is not authorized. Complete lark-cli auth login for the profile, then rerun init.`)
  }
  if (bot?.status !== 'ready') {
    throw new FeishuAskError('FEISHU_ASK_BOT_NOT_READY', 'The Feishu app bot identity is not ready. Check the app configuration in lark-cli.')
  }
  const config = createConfig({
    userOpenId: user.openId,
    cliPath,
    port: flags.port === undefined ? 17890 : parseInteger(flags.port, 'port'),
    timeoutSeconds: flags.timeout === undefined ? 900 : parseInteger(flags.timeout, 'timeout'),
    ...(larkProfile ? { larkProfile } : {}),
  })
  const file = writeConfig(config)
  printJson({ ok: true, configured: true, configPath: file, port: config.port, cliPath: config.cliPath, ...(config.larkProfile ? { larkProfile: config.larkProfile } : {}) })
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', chunk => { data += chunk })
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', reject)
  })
}

async function cmdAsk(flags) {
  let request
  if (flags.json !== undefined) {
    try { request = JSON.parse(flags.json) } catch { throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', '--json must contain a JSON object') }
  } else if (flags.input !== undefined) {
    const text = flags.input === '-' ? await readStdin() : fs.readFileSync(path.resolve(flags.input), 'utf8')
    try { request = JSON.parse(text) } catch { throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', 'Input must contain a JSON object') }
  } else {
    request = {
      question: flags.question,
      ...(flags.title !== undefined ? { title: flags.title } : {}),
      ...(flags.detail !== undefined ? { detail: flags.detail } : {}),
      ...(flags.source !== undefined ? { source: flags.source } : {}),
      ...(flags.option ? { options: flags.option.map(label => ({ label })) } : {}),
      ...(flags['no-text'] ? { allowText: false } : {}),
      ...(flags['allow-text'] ? { allowText: true } : {}),
      ...(flags.timeout !== undefined ? { timeoutSeconds: parseInteger(flags.timeout, 'timeout') } : {}),
    }
  }
  const controller = new AbortController()
  const onSignal = () => controller.abort()
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  try {
    const answer = await askFeishu(request, { signal: controller.signal })
    printJson({ ok: true, answer })
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
  }
}

function removeOwnPid() {
  try {
    if (fs.readFileSync(pidPath(), 'utf8').trim() === String(process.pid)) fs.unlinkSync(pidPath())
  } catch {}
}

async function cmdServe() {
  const config = readConfig()
  const log = (level, message, details = {}) => appendLog(level, message, details)
  const bridge = new FeishuAskBridge(config, { log })
  const server = createAskServer({ config, bridge, onShutdown: () => shutdown('http') })
  let closing = false

  const shutdown = async (reason) => {
    if (closing) return
    closing = true
    log('info', 'shutting down Feishu ask bridge', { reason })
    try { await bridge.stop() } catch (error) { log('warn', 'bridge stop error', { error: String(error?.message ?? error) }) }
    await new Promise(resolve => {
      server.close(() => resolve())
      server.closeIdleConnections?.()
      setTimeout(() => { server.closeAllConnections?.(); resolve() }, 1500).unref?.()
    })
    removeOwnPid()
    process.exit(0)
  }

  try {
    await bridge.start()
    await new Promise((resolve, reject) => {
      const onError = error => { server.off('listening', onListening); reject(error) }
      const onListening = () => { server.off('error', onError); resolve() }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(config.port, config.host)
    })
    fs.writeFileSync(pidPath(), `${process.pid}\n`, 'utf8')
    log('info', 'Feishu ask bridge listening', { host: config.host, port: config.port, pid: process.pid })
    process.on('exit', removeOwnPid)
    process.on('SIGINT', () => { void shutdown('SIGINT') })
    process.on('SIGTERM', () => { void shutdown('SIGTERM') })
  } catch (error) {
    log('error', 'Feishu ask bridge failed to start', { error: String(error?.message ?? error) })
    try { await bridge.stop() } catch {}
    try { server.close() } catch {}
    throw error
  }
}

async function cmdStatus() {
  const config = readConfig()
  printJson({ ok: true, ...(await status(config)) })
}

async function cmdStart() {
  const config = readConfig()
  const health = await ensureServer({ config })
  printJson({ ok: true, running: true, ...health })
}

async function cmdStop() {
  const result = await stopServer(readConfig())
  printJson(result)
}

async function main() {
  const { positional, flags } = parseFlags(process.argv.slice(2))
  const command = positional[0] || (flags.help ? 'help' : '')
  if (flags.help || command === 'help' || command === '--help' || command === '-h') { writeStdout(USAGE); return }
  if (command === 'init') await cmdInit(flags)
  else if (command === 'serve') await cmdServe()
  else if (command === 'ask') await cmdAsk(flags)
  else if (command === 'start') await cmdStart()
  else if (command === 'status') await cmdStatus()
  else if (command === 'stop') await cmdStop()
  else throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', `Unknown command "${command}". Run feishu-ask --help.`)
}

main().catch(error => {
  const payload = { ok: false, error: { code: error?.code || 'FEISHU_ASK_ERROR', message: String(error?.message ?? error) } }
  writeStderr(`${JSON.stringify(payload, null, 2)}\n`)
  process.exitCode = exitCodeFor(error)
})
