import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { API_VERSION, SERVICE_NAME } from './config.mjs'
import { FeishuAskError } from './errors.mjs'

const MAX_BODY_BYTES = 64 * 1024

function sendJson(res, statusCode, value) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(value)
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function authorized(req, token) {
  const actual = req.headers.authorization
  if (typeof actual !== 'string') return false
  const expected = `Bearer ${token}`
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      throw new FeishuAskError('FEISHU_ASK_BODY_TOO_LARGE', `Request body exceeds ${MAX_BODY_BYTES} bytes`)
    }
    chunks.push(chunk)
  }
  let value
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', 'Request body must be valid JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new FeishuAskError('FEISHU_ASK_INVALID_REQUEST', 'Request body must be a JSON object')
  }
  return value
}

function statusFor(error) {
  if (error?.code === 'FEISHU_ASK_TIMEOUT') return 408
  if (error?.code === 'FEISHU_ASK_CANCELLED') return 499
  if (error?.code === 'FEISHU_ASK_INVALID_REQUEST') return 400
  if (error?.code === 'FEISHU_ASK_BODY_TOO_LARGE') return 413
  if (error?.code === 'FEISHU_ASK_STOPPING' || error?.code === 'FEISHU_ASK_LISTENER_TIMEOUT') return 503
  return 502
}

export function createAskServer({ config, bridge, onShutdown = async () => {} }) {
  const startedAt = Date.now()
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${config.host}:${config.port}`)
      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: SERVICE_NAME,
          apiVersion: API_VERSION,
          pid: process.pid,
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          ...bridge.publicStatus(),
        })
        return
      }

      if (req.headers.origin) {
        sendJson(res, 403, { ok: false, error: { code: 'FEISHU_ASK_FORBIDDEN_ORIGIN', message: 'Browser-origin requests are not accepted by this local bridge' } })
        return
      }
      if (req.method === 'POST' && (url.pathname === '/ask' || url.pathname === '/shutdown')) {
        if (!authorized(req, config.localToken)) {
          sendJson(res, 401, { ok: false, error: { code: 'FEISHU_ASK_UNAUTHORIZED', message: 'A valid local bridge token is required' } })
          return
        }
      } else {
        sendJson(res, 404, { ok: false, error: { code: 'FEISHU_ASK_NOT_FOUND', message: 'Not found' } })
        return
      }

      if (url.pathname === '/shutdown') {
        const body = JSON.stringify({ ok: true, stopping: true })
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(body),
          'cache-control': 'no-store',
          connection: 'close',
        })
        res.end(body, () => { setTimeout(() => { void onShutdown() }, 30) })
        return
      }

      const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
      if (!contentType.startsWith('application/json')) {
        sendJson(res, 415, { ok: false, error: { code: 'FEISHU_ASK_INVALID_REQUEST', message: 'Content-Type must be application/json' } })
        return
      }
      const body = await readJsonBody(req)
      const controller = new AbortController()
      res.on('close', () => { if (!res.writableEnded) controller.abort() })
      try {
        const answer = await bridge.ask(body, { signal: controller.signal })
        sendJson(res, 200, { ok: true, answer })
      } catch (error) {
        if (!res.writableEnded && !res.destroyed) {
          sendJson(res, statusFor(error), {
            ok: false,
            error: {
              code: typeof error?.code === 'string' ? error.code : 'FEISHU_ASK_FAILED',
              message: String(error?.message ?? error),
            },
          })
        }
      }
      return
    } catch (error) {
      if (!res.writableEnded && !res.destroyed) {
        sendJson(res, error?.code === 'FEISHU_ASK_BODY_TOO_LARGE' ? 413 : 400, {
          ok: false,
          error: {
            code: typeof error?.code === 'string' ? error.code : 'FEISHU_ASK_BAD_REQUEST',
            message: String(error?.message ?? error),
          },
        })
      }
    }
  })
}
