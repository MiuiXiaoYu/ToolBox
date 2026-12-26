import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FeishuAskError } from './errors.mjs'

export const PACKAGE_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
export const SERVICE_NAME = 'feishu-ask'
export const API_VERSION = 1

export function stateDir() {
  if (process.env.FEISHU_ASK_STATE_DIR) return path.resolve(process.env.FEISHU_ASK_STATE_DIR)
  const dshHome = process.env.DSH_HOME ? path.resolve(process.env.DSH_HOME) : path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'feishu-ask')
}

export function configPath() {
  return path.join(stateDir(), 'config.json')
}

export function runDir() {
  return path.join(stateDir(), 'run')
}

export function logPath() {
  return path.join(runDir(), 'bridge.log')
}

export function pidPath() {
  return path.join(runDir(), 'server.pid')
}

export function defaultCliPath() {
  if (process.env.FEISHU_ASK_LARK_CLI) return path.resolve(process.env.FEISHU_ASK_LARK_CLI)
  const profileDir = process.env.DSH_PROFILE_DIR || path.join(os.homedir(), '.dsh', 'profiles', 'desktop')
  return path.join(profileDir, 'node_modules', '@larksuite', 'cli', 'bin', process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli')
}

export function createConfig({ userOpenId, cliPath = defaultCliPath(), port = 17890, timeoutSeconds = 900, larkProfile }) {
  if (typeof userOpenId !== 'string' || !/^ou_[A-Za-z0-9_-]+$/.test(userOpenId)) {
    throw new FeishuAskError('FEISHU_ASK_INVALID_USER', 'lark-cli did not report a valid user open_id')
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new FeishuAskError('FEISHU_ASK_INVALID_PORT', 'port must be an integer from 1024 to 65535')
  }
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > 3600) {
    throw new FeishuAskError('FEISHU_ASK_INVALID_TIMEOUT', 'default timeout must be an integer from 10 to 3600 seconds')
  }
  if (larkProfile !== undefined && (typeof larkProfile !== 'string' || !/^[A-Za-z0-9._-]+$/.test(larkProfile))) {
    throw new FeishuAskError('FEISHU_ASK_INVALID_PROFILE', 'larkProfile must be a simple profile name')
  }
  return {
    schemaVersion: 1,
    cliPath: path.resolve(cliPath),
    ...(larkProfile ? { larkProfile } : {}),
    targetOpenId: userOpenId,
    allowedOpenIds: [userOpenId],
    host: '127.0.0.1',
    port,
    localToken: crypto.randomBytes(32).toString('hex'),
    defaultTimeoutSeconds: timeoutSeconds,
    configuredAt: new Date().toISOString(),
  }
}

export function validateConfig(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'configuration is not a JSON object')
  }
  if (value.schemaVersion !== 1) throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'unsupported configuration schemaVersion')
  if (typeof value.cliPath !== 'string' || !path.isAbsolute(value.cliPath)) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'cliPath must be an absolute path')
  }
  if (value.larkProfile !== undefined && (typeof value.larkProfile !== 'string' || !/^[A-Za-z0-9._-]+$/.test(value.larkProfile))) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'larkProfile must be a simple profile name')
  }
  if (value.host !== '127.0.0.1') throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'the bridge only listens on 127.0.0.1')
  if (!Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'port must be an integer from 1024 to 65535')
  }
  if (typeof value.targetOpenId !== 'string' || !/^ou_[A-Za-z0-9_-]+$/.test(value.targetOpenId)) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'targetOpenId is not a valid Feishu open_id')
  }
  if (!Array.isArray(value.allowedOpenIds) || value.allowedOpenIds.length === 0 || !value.allowedOpenIds.every(id => typeof id === 'string' && /^ou_[A-Za-z0-9_-]+$/.test(id))) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'allowedOpenIds must be a non-empty array of Feishu open_ids')
  }
  if (!value.allowedOpenIds.includes(value.targetOpenId)) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'allowedOpenIds must include targetOpenId')
  }
  if (typeof value.localToken !== 'string' || value.localToken.length < 32) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'localToken is missing or too short')
  }
  if (!Number.isInteger(value.defaultTimeoutSeconds) || value.defaultTimeoutSeconds < 10 || value.defaultTimeoutSeconds > 3600) {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', 'defaultTimeoutSeconds must be an integer from 10 to 3600')
  }
  return value
}

export function readConfig() {
  const file = configPath()
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new FeishuAskError('FEISHU_ASK_NOT_CONFIGURED', `Feishu questions is not configured yet. Follow the post-import setup guide in "${path.join(PACKAGE_ROOT, 'README.md')}"; after creating the lark-cli profile, run: node "${path.join(PACKAGE_ROOT, 'src', 'cli.mjs')}" init --lark-profile feishu-ask`)
    }
    throw error
  }
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    throw new FeishuAskError('FEISHU_ASK_CONFIG_INVALID', `Cannot parse ${file}`)
  }
  return validateConfig(value)
}

export function writeConfig(value) {
  validateConfig(value)
  const file = configPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temporary, file)
  return file
}

export function appendLog(level, message, details = {}) {
  try {
    fs.mkdirSync(runDir(), { recursive: true })
    const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...details })
    fs.appendFileSync(logPath(), `${line}\n`, 'utf8')
  } catch {
    // Logging must never break an answer or shutdown.
  }
}

export function readLogTail(lineCount = 20) {
  try {
    return fs.readFileSync(logPath(), 'utf8').trimEnd().split(/\r?\n/).slice(-lineCount).join('\n')
  } catch {
    return ''
  }
}
