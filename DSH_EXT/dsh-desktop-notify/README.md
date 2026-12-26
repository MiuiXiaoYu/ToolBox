# @local/dsh-desktop-notify

Windows native toast notifications for the Harness Desktop window. A toast is
shown when

| Moment | Source | Toast title |
|---|---|---|
| A turn ends normally | `turn/end` reason `completed` (session event) | `<workspace> · 任务完成` |
| The Harness waits for you: approval | `approval/request` | `需要你确认（审批）` |
| The Harness waits for you: question | `user-questions/request` | `需要你回答` |
| The Harness waits for you: plan review | `user-questions/request` with `intent.kind === 'plan-review'` | `计划待审阅` |
| A turn fails | `turn/end` reason `error` | `<workspace> · 任务失败` |
| An agent fails outside a turn | `api-session/error` | `任务失败` |
| A turn stops at the output limit | `turn/end` reason `max-tokens` | `<workspace> · 任务未完成` |

While the application window is focused, the gate is three-way: a toast about the
task already on screen is never shown, a toast about a *different* task follows
`notifyFocusedOthers` (off by default), and an unknown task counts as the one on
screen. The page learns the task on screen from the session-scoped
`conversation.composer.dock` slot and reports changes to the Host, which passes the
pair to [`toast.ps1`](toast.ps1) so the decision happens where the foreground
window is known. Identical title+body pairs within `dedupeWindowMs` collapse into
one. `aborted`, `interrupted`, `blocked`, and `forked` turn ends stay silent: the
user caused them.

## Configuration

Every key is optional and lives in the row `config` of `cordis.patch.yml`. The
`UI` column marks the volatile fields the bundle's own page edits; the rest are
ordinary configuration, because they are read while the plugin starts.

| Key | Default | UI | Meaning |
|---|---|---|---|
| `enabled` | `true` | ✓ | Master switch. |
| `appId` | `com.deepseek.dsh` | | Registered AppUserModelID the toast is attributed to. This installation publishes it with its Start Menu shortcut, so the toast reads "DeepSeek Harness" and carries the app icon. |
| `notifyTurnComplete` | `true` | ✓ | Toast on `turn/end` reason `completed`. |
| `notifyTurnFailure` | `true` | ✓ | Toast on `turn/end` reason `error` and on `api-session/error`. |
| `notifyTurnIncomplete` | `true` | ✓ | Toast on `turn/end` reason `max-tokens`. |
| `notifyApproval` | `true` | ✓ | Toast while an approval request waits. |
| `notifyQuestions` | `true` | ✓ | Toast while a user question or plan review waits. |
| `notifySubagents` | `false` | ✓ | Include subagent sessions; one message often ends many delegated turns. |
| `onlyWhenUnfocused` | `true` | ✓ | The focus gate. Off means always notify. |
| `notifyFocusedOthers` | `false` | ✓ | While the window is focused, still notify about a task other than the one on screen. The task on screen stays silent. |
| `jumpOnClick` | `true` | ✓ | Carry the app's `dsh://open` launch string and select the task that toast was about when the window regains focus. A plugin cannot raise the window on a click here — see *Click-through*. |
| `dedupeWindowMs` | `3000` | ✓ | Suppress an identical title+body repeated inside this window, in milliseconds. |
| `maxTitleChars` / `maxBodyChars` | `64` / `200` | | Text budgets applied before the toast is built. |
| `powershellPath` | inferred | | Absolute path to Windows PowerShell 5.1. |
| `logPath` | empty (off) | | Append a `SHOWN` / `SKIP:foreground` / `DROP` / failure line per attempt. Use it to verify the channel; `testOnActivate` forces the `SHOWN` branch. |
| `testOnActivate` | `false` | | Show one toast on activation, ignoring the focus gate. |
## Settings page

The bundle's browser half (`client.js`) registers the bundle's own configuration
page into `plugins.bundle.config`, keyed by the package name, so it renders on
the bundle's details page under **Plugins** between its description and its rows.
It edits exactly the volatile fields above.

**Where to find it:** the sidebar **Plugins** page → *Installed plugins* → the
"Desktop notifications" card → its details page. The configuration section sits
between the description and the row list. This is not **Settings → Plugins**: that
section keeps the read-only built-in inventory and never hosts a bundle's own
form, which is why the page lives on the Plugins page instead.

- Values and writes come from `ctx.configForms.get('desktop-notify')` — the Host
  entry id is also the settings namespace. `getSnapshot()` exposes
  `{ status, value, revision, writable }` and `mutate(operations, revision)`
  applies a revision-fenced write, so a change made elsewhere is refused instead
  of silently overwritten.
- A save goes through the settings service into the **profile patch**, which is
  the user's own layer and survives bundle upgrades. Only an explicit Save
  writes; leaving the page discards staged edits.
- Volatile fields arrive in `apply` as live references; `index.js` reads them
  through `.get()` at the moment of use, so a saved switch changes behavior
  without restarting the plugin.
- The page is plain JavaScript with its own controls (`role="switch"` with
  `aria-checked`), styled only with the `--dsw-alias-*` theme tokens, and it
  never imports a Harness Client package.
- The plugin registers `settings.configure({ auto: false })` so a client that
  later builds pages from schemas does not render a second, automatic page.

## Click-through

Clicking a toast should open the task it is about. That is **not achievable from a
plugin on this build**, and the measured chain is worth recording so nobody
retries it blindly:

1. **No click callback exists.** The application's shortcut carries no
   `System.AppUserModel.ToastActivatorCLSID` and no
   `HKCU\Software\Classes\AppUserModelId\com.deepseek.dsh` exists, so a WinRT
   toast from this plugin cannot hand a click to code.
2. **A click runs no registered protocol handler.** A private scheme whose handler
   writes a marker file was tested: `Start-Process` of the scheme wrote the marker,
   while clicking a toast carrying that same scheme wrote nothing. Unregistered,
   the same click shows Windows' "choose an app" dialog. What a click actually does
   is relaunch the AUMID's own executable with the toast's `launch` string as an
   argument — `DeepSeek Harness.exe "dsh://open/?pid=…"` was observed in the
   process table during a click — and the single-instance lock makes it quit.
3. **That relaunch does not raise the window.** `focusPrimaryWindow()` ends in a
   bare `BrowserWindow.focus()`, which cannot bring a background window forward on
   Windows; the visible result is the taskbar flash. The same build already uses
   the working form — `window.moveTop(); window.focus()` — in its post-update path.
4. **A helper cannot take the foreground after such a click.** Watching for the
   relaunch worked (two clicks detected within 350 ms), and a helper was launched
   that tried `SetForegroundWindow`, `AttachThreadInput`, a topmost flip,
   `SwitchToThisWindow`, and a synthetic ALT press, with retries for ~2 s. Every
   one of them was denied in the real click scenario; they only succeed in the
   artificial case where the caller itself just set the foreground.

What this bundle does provide is the **task** half, which works as soon as the
window has focus by any means:

- While showing a toast the Host records which session it was about.
- `GET /desktop-notify/jump-target` serves that session id **once**, only while the
  target is younger than 120 s and only while `jumpOnClick` is on; it is a
  loopback same-origin route registered through the `webServer` service, and it
  answers `{ sessionId: null }` in every other case.
- The page asks that route when the window regains focus (and when a hidden
  document becomes visible), then calls `ctx.uiWorkspace.openSession(sessionId)`.

The toast's `launch` is the app's own `dsh://open`, so the moment the shell raises
the window itself — see below — the click starts working with no further change.
Consequences today: clicking flashes the taskbar, and switching back to Harness
within two minutes opens the task that notified you. `jumpOnClick: false` drops
both the launch string and the jump.

### Upstream fix

A two-line change in the Desktop shell makes the click work as designed: use
`window.moveTop(); window.focus()` (or `app.focus({ steal: true })`) in
`focusPrimaryWindow()`, as the post-update path already does, so the relaunch a
click causes raises the window. Registering a toast activator CLSID would
additionally let a click reach application code directly.

## Why the toast is not Electron's `Notification`

The Desktop shell starts this Host as an Electron child **in Node mode**
(`ELECTRON_RUN_AS_NODE=1`, entry `dsh-desktop-host/lib/index.js`), so the
`electron` module is not resolvable, and the shell's IPC channel accepts only a
closed whitelist of messages — `ready`, `shutdown`, `quit-inspection`,
`update-tasks`, `platform-session`. Sending anything else makes the shell treat
the message as an invalid IPC event and terminate the Host.

A Host plugin therefore cannot construct Electron's `Notification`, and it
cannot read `BrowserWindow.isFocused()` either. It uses the API Electron's own
Windows notifications are built on — the WinRT
`Windows.UI.Notifications.ToastNotificationManager`, driven by
[`toast.ps1`](toast.ps1) through the `subprocess` service — and derives "the
window is focused" from the foreground window: the app window is owned by the
Electron main process, which is this Host's parent (`process.ppid`). The focus
check and the toast share one helper process, so the decision cannot race.

Windows PowerShell 5.1 is required rather than `pwsh`: PowerShell 7 has no WinRT
type projection. Both branches (`SHOWN`, `SKIP:foreground`) print one status
token on stdout.

## Packaging and installing

The bundle ships as a tarball that `plugin_manager` installs directly:

```powershell
$node = '<bundled node>\node.exe'; $pnpm = '<bundled pnpm>\bin\pnpm.mjs'
& $node $pnpm pack --pack-destination .\dist
```

then `plugin_manager` with `action: install_bundle` and the absolute `.tgz` path
as `target`. pnpm extracts the tarball into the profile, so the installed plugin
is a real copy that no longer depends on this directory — unlike a
`link:` install, which breaks as soon as the source directory moves or empties.
The `files` list must keep `cordis.patch.yml` (without it the install reports
`not-a-bundle`), `toast.ps1` (without it every toast fails), and `client.js`
(without it the settings page and every client registration disappear).

`toast.ps1` is resolved relative to this module, so a package directory that
moved or lost files fails every toast with an opaque PowerShell `-File`
parameter error. Activation therefore checks for it once and reports
`toast helper is missing at …` instead of failing silently.

