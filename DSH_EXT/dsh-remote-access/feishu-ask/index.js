import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { askFeishu } from './src/client.mjs'

// This is a workspace-linked local bundle, so Node's normal bare-specifier
// lookup cannot see packages shipped inside DSH's own installation. Resolve
// the tool helper from the running DSH installation instead of duplicating it.
const dshToolsCandidates = [
  process.env.DSH_INSTALL_DIR
    ? path.resolve(process.env.DSH_INSTALL_DIR, '..', 'dsh-tools', 'lib', 'index.js')
    : undefined,
  process.resourcesPath
    ? path.join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'index.js')
    : undefined,
  process.argv[1]?.includes('app.asar')
    ? path.join(process.argv[1].slice(0, process.argv[1].indexOf('app.asar') + 'app.asar'.length), 'dsh', 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'index.js')
    : undefined,
].filter(Boolean)
const toolsEntry = dshToolsCandidates.find(candidate => fs.existsSync(candidate))
if (!toolsEntry) throw new Error(`Feishu questions could not locate DSH's tool helper. Checked: ${dshToolsCandidates.join(', ') || '(no DSH installation path available)'}`)
let defineTool
try {
  ({ defineTool } = await import(pathToFileURL(toolsEntry).href))
} catch (error) {
  throw new Error(`Feishu questions could not load DSH's tool helper from ${toolsEntry}: ${error.message}`)
}

export const name = 'feishu-ask'
export const inject = ['tools']

function integerInRange(value, fallback, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

export function apply(ctx, config = {}) {
  const defaultTimeoutSeconds = integerInRange(config.defaultTimeoutSeconds, 900, 10, 3600)
  const defaultAllowText = config.defaultAllowText !== false
  const defaultSource = typeof config.source === 'string' && config.source.trim() ? config.source.trim().slice(0, 80) : 'DSH'

  ctx.tools.register(defineTool({
    name: 'ask_feishu',
    host: 'independent',
    description: 'Ask the user a question through a Feishu interactive card and wait for their reply. Use when you are blocked on a human decision, confirmation, or missing information and the user may answer from Feishu instead of the DSH window. Supports up to five choice buttons and an optional manual text input; the reply returns as a normal tool result. Do not use for progress reports. A timeout or error is never approval.',
    parameters: {
      question: {
        type: 'string',
        required: true,
        description: 'The specific, self-contained question to ask the user.',
      },
      title: {
        type: 'string',
        description: 'Optional short card title, at most 80 characters.',
      },
      detail: {
        type: 'string',
        description: 'Optional supporting context for the question, at most 4,000 characters.',
      },
      options: {
        type: 'array',
        description: 'Optional choice buttons (at most five). Put the recommended choice first and keep labels short and distinct.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            label: { type: 'string', required: true, description: 'Short button label, at most 80 characters.' },
            description: { type: 'string', description: 'Optional one-sentence consequence or tradeoff.' },
          },
        },
      },
      allow_text: {
        type: 'boolean',
        description: 'Whether to show a manual text-answer form. Defaults to true. If there are no options, the form is always shown.',
      },
      timeout_seconds: {
        type: 'integer',
        description: 'Seconds to wait for an answer, from 10 to 3600. Defaults to the plugin setting (900). A timeout is reported as an error, never as approval.',
      },
      source: {
        type: 'string',
        description: 'Optional short label naming the project or task shown on the card.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true },
          value: { type: 'string', required: true },
          label: { type: 'string' },
          answeredAt: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const result = await askFeishu({
        question: args.question,
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.detail !== undefined ? { detail: args.detail } : {}),
        ...(args.options !== undefined ? { options: args.options } : {}),
        allow_text: args.allow_text ?? defaultAllowText,
        timeout_seconds: args.timeout_seconds ?? defaultTimeoutSeconds,
        source: args.source ?? defaultSource,
      }, { signal: exec?.signal })
      return {
        kind: result.kind,
        value: result.value,
        ...(result.label !== undefined ? { label: result.label } : {}),
        ...(result.answeredAt !== undefined ? { answeredAt: result.answeredAt } : {}),
      }
    },
  }))
}
