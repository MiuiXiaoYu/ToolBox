/**
 * Windows native toast notifications for the Harness Desktop app (Host half).
 *
 * A toast is shown when
 *   1. a turn ends (`turn/end` with reason `completed`),
 *   2. the Harness waits for the user — an approval request, a user question, or
 *      a plan review (`approval/request`, `user-questions/request`),
 *   3. a turn fails or an agent fails outside a turn (`turn/end` reason `error`,
 *      `api-session/error`),
 * and only while the application window is not focused.
 *
 * Why WinRT instead of Electron's `Notification`: this Host is not an Electron
 * process. The Desktop shell starts it as an Electron child in Node mode
 * (`ELECTRON_RUN_AS_NODE=1`, `dsh-desktop-host/lib/index.js`), so `electron`
 * resolves to nothing, and the shell's IPC channel accepts a closed whitelist of
 * messages (`ready`, `shutdown`, `quit-inspection`, `update-tasks`,
 * `platform-session`) — an unknown message is treated as an invalid IPC event
 * and the shell terminates the Host. `toast.ps1` therefore calls the same
 * Windows API that Electron's own notification uses on Windows
 * (`Windows.UI.Notifications.ToastNotificationManager`), under the app's
 * registered AppUserModelID, which is why the toast is attributed to
 * "DeepSeek Harness".
 *
 * Focus detection has the same constraint: `BrowserWindow.isFocused()` is
 * main-process state a Host plugin cannot read, so `toast.ps1` compares the
 * foreground window's owning process with the Electron main process, which is
 * this Host's parent (`process.ppid`) and the process that owns the app window.
 * The check and the toast share one subprocess, so the decision cannot race.
 *
 * The settings page in `client.js` edits the fields marked volatile below. The
 * settings service projects only volatile fields into a form, so these arrive as
 * live references that must be read through `.get()` at the moment of use; the
 * remaining fields are ordinary configuration, changed in `cordis.patch.yml`.
 *
 * Click-through: a click cannot be turned into a raised window from this plugin.
 * The shell registers no toast activation CLSID, so a click runs no handler of
 * ours; Windows only relaunches the AUMID's own executable with the toast's launch
 * string (measured), and that relaunch does not raise the window either, because
 * the shell's `focusPrimaryWindow()` ends in a bare `BrowserWindow.focus()`.
 * External processes cannot take the foreground after such a click either — every
 * documented technique was tried and denied. The launch therefore carries the
 * app's own `dsh://open`, so the click raises the window as soon as the shell uses
 * `window.moveTop()` or `app.focus({ steal: true })` there. What this bundle does
 * own is the task half: it remembers which session a toast was about, serves that
 * once on `GET /desktop-notify/jump-target`, and the page selects it whenever the
 * window regains focus.
 *
 * @see README.md for the row `config` keys and the measured evidence.
 */
import z from '@deepseek-ai/schemastery';
import { appendFileSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Loader identity for the row this bundle inserts. */
export const name = 'desktop-notify';

/** The toast runs through the profile's mounted subprocess provider. */
export const inject = ['subprocess'];

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));
const TOAST_SCRIPT = join(PACKAGE_DIR, 'toast.ps1');

/** Longest toast a Windows Action Center entry can carry before it is unreadable. */
const MAX_RECENT = 64;

/**
 * Row schema. Volatile fields are the ones the settings page may write: the
 * settings service exposes exactly those, and the loader swaps their values
 * without restarting the plugin. Everything else is ordinary configuration that
 * only `cordis.patch.yml` changes, because it is read while the plugin starts.
 */
export const Config = z.object({
  /** Master switch. */
  enabled: z.boolean().default(true).volatile(),
  /** Toast when a turn ends with reason `completed`. */
  notifyTurnComplete: z.boolean().default(true).volatile(),
  /** Toast when a turn fails or an agent fails outside a turn. */
  notifyTurnFailure: z.boolean().default(true).volatile(),
  /** Toast when a turn stops without finishing (`max-tokens`). */
  notifyTurnIncomplete: z.boolean().default(true).volatile(),
  /** Toast when an approval is waiting. */
  notifyApproval: z.boolean().default(true).volatile(),
  /** Toast when the agent asks a question or waits for a plan review. */
  notifyQuestions: z.boolean().default(true).volatile(),
  /** Include subagent sessions (off: one message can end many delegated turns). */
  notifySubagents: z.boolean().default(false).volatile(),
  /** Suppress the toast while the application window is focused. */
  onlyWhenUnfocused: z.boolean().default(true).volatile(),
  /** While the window is focused, still notify about a task other than the one on screen. */
  notifyFocusedOthers: z.boolean().default(false).volatile(),
  /** Raise the window on a click, then select the task the toast was about. */
  jumpOnClick: z.boolean().default(true).volatile(),
  /** Suppress an identical title+body repeated within this window, in milliseconds. */
  dedupeWindowMs: z.number().step(1).min(0).max(60000).default(3000).volatile(),
  /** Registered AppUserModelID the toast is attributed to (see `Get-StartApps`). */
  appId: z.string().default('com.deepseek.dsh'),
  /** Absolute path to Windows PowerShell 5.1; empty resolves the default/`PATH`. */
  powershellPath: z.string().default(''),
  /** Append `SHOWN` / `SKIP:foreground` / failure lines here; empty disables. */
  logPath: z.string().default(''),
  maxTitleChars: z.number().step(1).min(8).max(200).default(64),
  maxBodyChars: z.number().step(1).min(16).max(1000).default(200),
  /** Show one toast during activation, ignoring the focus gate (channel test). */
  testOnActivate: z.boolean().default(false),
});

/** Fallbacks for activation without a validated row (for example a bare `apply`). */
const DEFAULTS = {
  enabled: true,
  notifyTurnComplete: true,
  notifyTurnFailure: true,
  notifyTurnIncomplete: true,
  notifyApproval: true,
  notifyQuestions: true,
  notifySubagents: false,
  onlyWhenUnfocused: true,
  notifyFocusedOthers: false,
  jumpOnClick: true,
  dedupeWindowMs: 3000,
  appId: 'com.deepseek.dsh',
  powershellPath: '',
  logPath: '',
  maxTitleChars: 64,
  maxBodyChars: 200,
  testOnActivate: false,
};

/**
 * Unwrap one configuration value. Volatile fields are live references whose
 * value changes without a restart, so they are read at the moment of use.
 * @param {unknown} value - raw schema value.
 * @returns {unknown} the current value.
 */
const current = (value) => (value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value);

/** @param {unknown} value @returns {string} */
const reason = (value) => (value instanceof Error ? value.message : String(value));

/**
 * Collapse notification text to one line of bounded length.
 * @param {unknown} value - raw title or body.
 * @param {number} max - character budget including the ellipsis.
 * @returns {string} flattened, trimmed text.
 */
function flatten(value, max) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim();
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

/**
 * Extract the visible text of one assistant message without depending on the
 * projection's block union beyond the `text` block both formats share.
 * @param {unknown} message - the `assistant/message` payload.
 * @returns {string} concatenated text, or an empty string.
 */
function messageText(message) {
  if (message === null || typeof message !== 'object') return '';
  const blocks = message.content ?? message.blocks;
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  const parts = [];
  for (const block of blocks) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
  }
  return parts.join(' ');
}

/**
 * `"<workspace> · "` prefix so a toast says which task it belongs to.
 * @param {{ header?: { cwd?: unknown } } | undefined} session - the session whose log grew.
 * @returns {string} prefix, or an empty string without a usable cwd.
 */
function sessionLabel(session) {
  const cwd = session?.header?.cwd;
  if (typeof cwd !== 'string' || cwd === '') return '';
  const folder = basename(cwd);
  return folder === '' ? '' : `${folder} · `;
}

/**
 * Toast tags must be 1-16 characters of an alphanumeric-ish set; anything else
 * makes `ToastNotification.Tag` throw.
 * @param {unknown} tag - requested tag.
 * @returns {string} sanitized tag, or an empty string.
 */
function sanitizeTag(tag) {
  return String(tag ?? '').replace(/[^A-Za-z0-9_-]/gu, '').slice(0, 16);
}

/**
 * Register the desktop notification plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx - profile-scope Host context.
 * @param {Record<string, any> | undefined} config - this row's validated configuration.
 */
export function apply(ctx, config) {
  const logger = ctx.logger('desktop-notify');

  /**
   * Read one configuration value now.
   * @param {string} key - a {@link Config} field name.
   * @returns {any} the current value, falling back to the built-in default.
   */
  const read = (key) => {
    const raw = config === null || config === undefined ? undefined : config[key];
    return raw === undefined ? DEFAULTS[key] : current(raw);
  };
  /** @param {string} key @returns {boolean} */
  const flag = (key) => read(key) === true;

  /** Append-only trace (a derived diagnostic, never a source of truth). */
  const trace = (line) => {
    const path = read('logPath');
    if (typeof path !== 'string' || path === '') return;
    try {
      appendFileSync(path, `${new Date().toISOString()} ${line}\n`);
    } catch {
      /* a failing trace must not affect notification */
    }
  };

  if (process.platform !== 'win32') {
    logger.info('desktop notifications are Windows-only; the plugin stays idle');
    return;
  }

  // This plugin ships its own page on the Plugins page, so Settings must not
  // synthesize one from the schema as well. `settings` is optional: a profile
  // without it simply keeps the automatic policy.
  ctx.inject(['settings'], (child) => {
    child.effect(() => {
      try {
        return child.settings.configure({ auto: false }, ctx.fiber);
      } catch (error) {
        logger.warn(`settings page policy not applied: ${reason(error)}`);
        return () => {};
      }
    }, 'desktop-notify: settings page policy');
  });

  /** Spawned toast processes still running, terminated on plugin unload. */
  const live = new Set();
  ctx.effect(() => () => {
    for (const handle of live) {
      try {
        handle.terminate();
      } catch {
        /* teardown is best effort */
      }
    }
    live.clear();
  });

  /** The window process a focused window must belong to: the Electron main process. */
  const windowPid = Number.isSafeInteger(process.ppid) && process.ppid > 0 ? process.ppid : 0;

  let resolvedPowerShell;
  /**
   * Resolve Windows PowerShell 5.1, the only interpreter on a stock Windows
   * install that projects the WinRT toast types (PowerShell 7 does not).
   * @returns {Promise<string>} absolute interpreter path.
   */
  async function resolvePowerShell() {
    if (resolvedPowerShell !== undefined) return resolvedPowerShell;
    const configured = String(read('powershellPath') ?? '');
    if (configured !== '' && existsSync(configured)) {
      resolvedPowerShell = configured;
      return resolvedPowerShell;
    }
    const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
    const stock = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    resolvedPowerShell = existsSync(stock) ? stock : await ctx.subprocess.resolveExecutable('powershell.exe');
    return resolvedPowerShell;
  }

  /** Title+body pairs already shown, for the dedupe window. */
  const recent = new Map();

  /** The task the last toast was about, handed to the page once focus returns. */
  const JUMP_ROUTE = '/desktop-notify/jump-target';
  /** Where the page reports which task it is showing. */
  const ACTIVE_ROUTE = '/desktop-notify/active-session';
  const JUMP_TTL_MS = 120000;
  let pendingJump;
  /** Last task the page reported showing, or '' while it has not reported. */
  let activeSessionId = '';

  /**
   * Serve and consume the pending jump target exactly once.
   * @returns {string | null} the session id a click should select.
   */
  function takePendingJump() {
    const pending = pendingJump;
    pendingJump = undefined;
    if (pending === undefined || !flag('jumpOnClick')) return null;
    if (Date.now() - pending.at > JUMP_TTL_MS) return null;
    trace(`jump served ${pending.sessionId}`);
    return pending.sessionId;
  }

  /**
   * Show one toast unless it is a repeat or the window is focused.
   * @param {{ title: string, body?: string, tag?: string, force?: boolean, sessionId?: string }} request - toast content and the task it belongs to.
   * @returns {Promise<void>} resolves after the helper exits; never rejects.
   */
  async function showToast({ title, body = '', tag = '', force = false, sessionId }) {
    if (!flag('enabled')) return;
    const cleanTitle = flatten(title, Number(read('maxTitleChars')) || DEFAULTS.maxTitleChars);
    const cleanBody = flatten(body, Number(read('maxBodyChars')) || DEFAULTS.maxBodyChars);
    if (cleanTitle === '') return;

    const key = `${cleanTitle}\u0000${cleanBody}`;
    const now = Date.now();
    const window = Math.max(0, Number(read('dedupeWindowMs')) || 0);
    const seenAt = recent.get(key);
    if (seenAt !== undefined && now - seenAt < window) {
      trace(`DROP duplicate "${cleanTitle}"`);
      return;
    }
    recent.set(key, now);
    if (recent.size > MAX_RECENT) {
      for (const [seen, at] of recent) if (now - at >= window) recent.delete(seen);
    }

    // Read the jump policy once, so the launch contract and the stored target agree.
    const jump = flag('jumpOnClick');
    if (jump && typeof sessionId === 'string' && sessionId !== '') pendingJump = { sessionId, at: now };

    // A click cannot be turned into a raised window from a plugin here (see the
    // README's measured chain), so the launch only carries the app's own scheme:
    // once the shell's own focus handling is fixed upstream, that click raises the
    // window and the focus-driven jump below selects the task on its own.
    const launch = jump ? 'dsh://open' : '';

    const gated = force !== true && flag('onlyWhenUnfocused') && windowPid > 0;
    const payload = JSON.stringify({
      title: cleanTitle,
      body: cleanBody,
      appId: String(read('appId') ?? DEFAULTS.appId),
      targetPid: gated ? windowPid : 0,
      tag: sanitizeTag(tag),
      launch,
      // The header decides the focused case: same task on screen stays silent,
      // another task follows notifyFocusedOthers, and an unknown id stays silent.
      sessionId: typeof sessionId === 'string' ? sessionId : '',
      activeSessionId,
      notifyFocusedOthers: flag('notifyFocusedOthers'),
    });

    try {
      const executable = await resolvePowerShell();
      const handle = ctx.subprocess.spawn({
        argv: [executable, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', TOAST_SCRIPT],
        cwd: PACKAGE_DIR,
        env: { DSH_TOAST_PAYLOAD: payload },
        stdio: { stdin: 'ignore', stdout: { maxBytes: 8192 }, stderr: { maxBytes: 8192 } },
        graceMs: 10000,
      });
      live.add(handle);
      const outcome = await handle.done;
      live.delete(handle);
      const stdout = flatten(handle.collected.stdout?.readFrom(0).text ?? '', 200);
      const stderr = flatten(handle.collected.stderr?.readFrom(0).text ?? '', 200);
      trace(`"${cleanTitle}" | "${cleanBody}" -> ${stdout === '' ? `exit=${String(outcome.exitCode)}` : stdout}${stderr === '' ? '' : ` stderr=${stderr}`}`);
      if (stdout === '' && outcome.exitCode !== 0) logger.warn(`toast failed (exit ${String(outcome.exitCode)}): ${stderr}`);
    } catch (error) {
      trace(`"${cleanTitle}" -> ERROR ${reason(error)}`);
      logger.warn(`toast could not be shown: ${reason(error)}`);
    }
  }

  /** Last assistant text per session, so a completion toast can quote the answer. */
  const lastAnswer = new Map();

  /**
   * Handle one committed session event.
   * @param {any} session - the session whose log grew.
   * @param {any} event - the appended `SessionEvent`.
   */
  function onSessionEvent(session, event) {
    const type = event?.type;
    if (type === 'assistant/message') {
      const text = messageText(event.data?.message);
      if (text === '') return;
      if (lastAnswer.size >= MAX_RECENT && !lastAnswer.has(session.id)) lastAnswer.delete(lastAnswer.keys().next().value);
      lastAnswer.set(session.id, text);
      return;
    }
    if (type !== 'turn/end') return;
    if (session.header?.origin === 'subagent' && !flag('notifySubagents')) return;

    const data = event.data ?? {};
    const kind = data.reason?.kind;
    const label = sessionLabel(session);
    const turn = `第 ${String(data.turn ?? '?')} 轮`;

    if (kind === 'completed') {
      const answer = lastAnswer.get(session.id) ?? '';
      lastAnswer.delete(session.id);
      if (!flag('notifyTurnComplete')) return;
      void showToast({
        title: `${label}任务完成`,
        body: answer === '' ? `${turn}已结束` : `${turn}已结束 · ${answer}`,
        tag: 'turn',
        sessionId: session.id,
      });
      return;
    }

    if (kind === 'error') {
      lastAnswer.delete(session.id);
      if (!flag('notifyTurnFailure')) return;
      const failure = data.reason?.error ?? {};
      const code = typeof failure.code === 'string' && failure.code !== '' ? ` (${failure.code})` : '';
      void showToast({
        title: `${label}任务失败`,
        body: `${turn}报错：${typeof failure.message === 'string' && failure.message !== '' ? failure.message : '未知错误'}${code}`,
        tag: 'turn',
        sessionId: session.id,
      });
      return;
    }

    if (kind === 'max-tokens') {
      lastAnswer.delete(session.id);
      if (!flag('notifyTurnIncomplete')) return;
      void showToast({ title: `${label}任务未完成`, body: `${turn}达到输出上限后停止，可让它继续。`, tag: 'turn', sessionId: session.id });
      return;
    }

    // `aborted` / `interrupted` / `blocked` / `forked` are user- or system-initiated
    // stops the user just caused; they do not deserve an interruption.
    lastAnswer.delete(session.id);
  }

  ctx.on('session/event', (session, event) => {
    try {
      onSessionEvent(session, event);
    } catch (error) {
      logger.warn(`session/event listener failed: ${reason(error)}`);
    }
  });

  // Approval and question dispatch are waterfalls: this listener observes only and
  // must always delegate, or it would claim the decision from the real answerer.
  ctx.on('approval/request', (request, next) => {
    try {
      if (flag('notifyApproval') && request?.signal?.aborted !== true) {
        const display = request?.displayReason;
        const detail = display?.['zh-CN'] ?? display?.['zh'] ?? display?.en ?? request?.reason ?? '';
        void showToast({
          title: '需要你确认（审批）',
          body: `${request?.toolName ?? '工具调用'}${detail === '' ? '' : ` · ${detail}`}`,
          tag: 'approval',
          sessionId: request?.agent?.id,
        });
      }
    } catch (error) {
      logger.warn(`approval/request listener failed: ${reason(error)}`);
    }
    return next();
  });

  ctx.on('user-questions/request', (request, next) => {
    try {
      const items = Array.isArray(request?.questions) ? request.questions : [];
      if (flag('notifyQuestions') && items.length > 0 && request?.signal?.aborted !== true) {
        const isPlanReview = items.some((item) => item?.intent?.kind === 'plan-review');
        const first = items[0] ?? {};
        const heading = typeof first.header === 'string' && first.header !== '' ? `${first.header}：` : '';
        const text = typeof first.question === 'string' && first.question !== '' ? first.question : '请回到 Harness 处理。';
        const more = items.length > 1 ? `（共 ${String(items.length)} 项）` : '';
        void showToast({
          title: isPlanReview ? '计划待审阅' : '需要你回答',
          body: `${heading}${text}${more}`,
          tag: 'question',
          sessionId: request?.agent?.id,
        });
      }
    } catch (error) {
      logger.warn(`user-questions/request listener failed: ${reason(error)}`);
    }
    return next();
  });

  ctx.on('api-session/error', (sessionId, message) => {
    try {
      if (!flag('notifyTurnFailure')) return;
      void showToast({ title: '任务失败', body: typeof message === 'string' ? message : '未知错误', tag: 'turn', sessionId });
    } catch (error) {
      logger.warn(`api-session/error listener failed: ${reason(error)}`);
    }
  });

  // The click itself cannot reach a plugin, so the page asks this route for the
  // task the last toast was about when the window regains focus. It answers once,
  // and only while the target is fresh and the jump policy is on.
  ctx.inject(['webServer'], (child) => {
    // The page reports the task it is showing, so a focused window can still notify
    // about a different one. In memory only; the client re-reports on every switch.
    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: ACTIVE_ROUTE,
      handler: (request, response) => {
        if (request.method !== 'POST') {
          response.writeHead(405, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          response.end('{"ok":false}');
          return;
        }
        let body = '';
        request.setEncoding?.('utf8');
        request.on('data', (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        request.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            if (typeof parsed?.sessionId === 'string' && parsed.sessionId !== '') {
              activeSessionId = parsed.sessionId;
              trace(`page shows ${activeSessionId}`);
            }
          } catch {
            /* a malformed report only means the gate keeps its safe default */
          }
          response.writeHead(204, { 'cache-control': 'no-store' });
          response.end();
        });
      },
    }), 'desktop-notify: active session route');

    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: JUMP_ROUTE,
      handler: (request, response) => {
        const get = request.method === 'GET';
        const target = get ? takePendingJump() : null;
        response.writeHead(get ? 200 : 405, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        });
        response.end(JSON.stringify({ sessionId: target }));
      },
    }), 'desktop-notify: jump target route');
  });

  // The helper is a sibling file resolved from this module's own location, so a
  // package directory that moved or lost files fails every toast with an opaque
  // PowerShell parameter error. Say so once, loudly, at activation instead.
  if (!existsSync(TOAST_SCRIPT)) {
    logger.warn(`toast helper is missing at ${TOAST_SCRIPT}; every notification will fail until it is restored`);
    trace(`MISSING HELPER ${TOAST_SCRIPT}`);
  }

  if (windowPid === 0) logger.warn('the application window process is unknown; the focus gate is disabled for this Host');
  logger.info(`desktop notifications active (appId=${String(read('appId') ?? DEFAULTS.appId)}, focusGate=${String(windowPid > 0 && flag('onlyWhenUnfocused'))})`);
  trace(`activated appId=${String(read('appId') ?? DEFAULTS.appId)} windowPid=${String(windowPid)} focusGate=${String(flag('onlyWhenUnfocused'))} subagents=${String(flag('notifySubagents'))}`);

  if (flag('testOnActivate')) {
    void showToast({ title: '桌面通知已启用', body: '这条测试通知忽略了窗口聚焦检查。', tag: 'activate', force: true });
  }
}
