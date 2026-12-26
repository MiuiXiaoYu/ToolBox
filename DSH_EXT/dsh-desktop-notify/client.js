/**
 * Desktop notifications, browser half: this bundle's own configuration page,
 * rendered on the Plugins page inside the bundle's details
 * (`plugins.bundle.config`, keyed by the package name).
 *
 * The page is a plain form over the row's volatile Config fields. It does not
 * persist anything itself: `ctx.configForms` exposes the Host-projected values
 * and a revision-fenced `mutate`, so a save goes through the real settings
 * service into the profile patch and a stale write is refused rather than
 * silently overwriting a change made elsewhere.
 *
 * Plain JavaScript on purpose: the browser module table supplies React, and the
 * plugin must not import any Harness Client package. Controls are built from
 * `createElement`, styled only with the `--dsw-alias-*` tokens the Theme
 * provider lists, so light and dark themes both follow the host.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-desktop-notify',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Host entry id (`entry.options.id`), which is also the settings namespace. */
    const ENTRY_ID = 'desktop-notify';
    /** This page's dictionary namespace. */
    const LOCALE = 'desktopNotify';
    /** The bundle's package name: the key the Plugins page dispatches. */
    const PACKAGE = '@local/dsh-desktop-notify';
    /** Same-origin route the Host serves with the task a click should select. */
    const JUMP_ROUTE = '/desktop-notify/jump-target';
    /** Same-origin route that tells the Host which task this page is showing. */
    const ACTIVE_ROUTE = '/desktop-notify/active-session';

    /** English copy. */
    const en = {
      summary: 'Windows toasts for finished turns, pending confirmations, and failures.',
      loading: 'Loading settings…',
      unavailable: 'This plugin is not loaded, so it cannot be configured right now.',
      readOnly: 'This deployment stores settings read-only.',
      save: 'Save',
      saving: 'Saving…',
      discard: 'Discard',
      saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
      conflict: 'Settings changed elsewhere. Discard your edits and try again.',
      dedupeInvalid: 'Enter a whole number of milliseconds between 0 and 60000.',
      sectionTiming: 'When to notify',
      sectionScope: 'Scope',
      optEnabled: 'Enable desktop notifications',
      optEnabledHint: 'When off, nothing is shown; the settings below are kept.',
      optTurnComplete: 'A turn finishes',
      optTurnFailure: 'A turn fails or reports an error',
      optTurnIncomplete: 'A turn stops at the output limit',
      optApproval: 'An approval is waiting',
      optQuestions: 'A question or plan review is waiting',
      optUnfocused: 'Only while the window is unfocused',
      optUnfocusedHint: 'Stay quiet while you are looking at the Harness window.',
      optFocusedOthers: 'Also notify about other tasks while focused',
      optFocusedOthersHint: 'When the window is in front but you are on a different task, still show the toast. The task on screen stays silent.',
      optJump: 'Open the task when the notification is clicked',
      optJumpHint: 'A click raises the window through the app protocol; the task that toast was about is then selected. Windows may only flash the taskbar when another app holds the foreground.',
      optSubagents: 'Include subagent sessions',
      optSubagentsHint: 'One message often ends several delegated turns, so this can notify repeatedly.',
      dedupeLabel: 'Repeat suppression window',
      dedupeHint: 'Milliseconds; the same title and body within this window is shown once.',
      yamlOnly: 'Advanced keys — notification app id, PowerShell path, and the trace log — stay in cordis.patch.yml.',
    };

    /** Simplified Chinese copy. */
    const zh = {
      summary: '一轮任务完成、需要你确认、任务失败时弹出 Windows 通知。',
      loading: '正在载入设置…',
      unavailable: '该插件当前未加载，暂时无法配置。',
      readOnly: '本部署的设置为只读。',
      save: '保存',
      saving: '保存中…',
      discard: '放弃修改',
      saveFailed: '本部署没有接受这些值，已保留供你修改。',
      conflict: '设置已在其他位置更新，请先放弃修改再重试。',
      dedupeInvalid: '请输入 0 到 60000 之间的整数毫秒数。',
      sectionTiming: '提醒时机',
      sectionScope: '触发范围',
      optEnabled: '启用桌面通知',
      optEnabledHint: '关闭后不再弹出任何通知，下面的配置会保留。',
      optTurnComplete: '一轮任务完成',
      optTurnFailure: '任务失败或报错',
      optTurnIncomplete: '达到输出上限后停止',
      optApproval: '需要你确认（审批）',
      optQuestions: '提问或计划待审阅',
      optUnfocused: '仅在窗口未聚焦时提醒',
      optUnfocusedHint: '你正看着 Harness 窗口时不打扰。',
      optFocusedOthers: '聚焦时也提醒其他任务',
      optFocusedOthersHint: '窗口在前台、但你已经在看别的任务时，仍然弹出提醒；正在看的那个任务保持安静。',
      optJump: '点击通知后打开该任务',
      optJumpHint: '点击会通过应用协议把窗口唤到前台，然后选中这条通知对应的任务。若前台被其他程序占用，Windows 可能只闪一下任务栏。',
      optSubagents: '包含子会话',
      optSubagentsHint: '一条消息常会结束多个子任务，开启后可能连续弹窗。',
      dedupeLabel: '相同内容的去重窗口',
      dedupeHint: '毫秒；这段时间内标题与正文都相同的通知只弹一次。',
      yamlOnly: '应用标识、PowerShell 路径、跟踪日志等高级项仍在 cordis.patch.yml 中配置。',
    };

    /** Styles, mounted by the component so unmounting removes them. */
    const CSS = [
      '.dswnt-root{display:grid;gap:14px;min-width:0}',
      '.dswnt-section{display:grid;gap:2px;min-width:0}',
      '.dswnt-heading{margin:0 0 4px;font-size:13px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-primary)}',
      '.dswnt-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:8px 0;border-top:.5px solid var(--dsw-alias-border-l1)}',
      '.dswnt-row:first-of-type{border-top:0}',
      '.dswnt-text{display:grid;gap:2px;min-width:0;flex:1 1 auto}',
      '.dswnt-label{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary)}',
      '.dswnt-hint{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}',
      '.dswnt-switch{position:relative;flex:0 0 auto;width:34px;height:20px;margin-top:1px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-2);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2);cursor:pointer;transition:background-color .15s ease}',
      '.dswnt-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);box-shadow:none}',
      '.dswnt-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dswnt-switch:disabled{opacity:.45;cursor:default}',
      '.dswnt-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-layer-1);box-shadow:0 0 0 .5px var(--dsw-alias-border-l1);transition:transform .15s ease}',
      '.dswnt-switch[aria-checked="true"] .dswnt-knob{transform:translateX(14px)}',
      '.dswnt-number{display:grid;gap:4px;justify-items:end;flex:0 0 auto}',
      '.dswnt-input{width:112px;box-sizing:border-box;padding:4px 8px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l2);border-radius:6px}',
      '.dswnt-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dswnt-invalid{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}',
      '.dswnt-footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding-top:6px;border-top:.5px solid var(--dsw-alias-border-l1)}',
      '.dswnt-spacer{flex:1 1 auto}',
      '.dswnt-button{font:inherit;font-size:13px;line-height:1.5;padding:4px 12px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.dswnt-button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.dswnt-button:disabled{opacity:.45;cursor:default}',
      '.dswnt-primary{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.dswnt-note{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}',
      '.dswnt-error{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}',
    ].join('');

    /** Boolean rows in render order, grouped by section. */
    const SECTIONS = [
      {
        title: 'sectionTiming',
        rows: [
          { key: 'enabled', label: 'optEnabled', hint: 'optEnabledHint' },
          { key: 'notifyTurnComplete', label: 'optTurnComplete' },
          { key: 'notifyTurnFailure', label: 'optTurnFailure' },
          { key: 'notifyTurnIncomplete', label: 'optTurnIncomplete' },
          { key: 'notifyApproval', label: 'optApproval' },
          { key: 'notifyQuestions', label: 'optQuestions' },
        ],
      },
      {
        title: 'sectionScope',
        rows: [
          { key: 'onlyWhenUnfocused', label: 'optUnfocused', hint: 'optUnfocusedHint' },
          { key: 'notifyFocusedOthers', label: 'optFocusedOthers', hint: 'optFocusedOthersHint' },
          { key: 'jumpOnClick', label: 'optJump', hint: 'optJumpHint' },
          { key: 'notifySubagents', label: 'optSubagents', hint: 'optSubagentsHint' },
        ],
      },
    ];

    /** The dedupe window is the only numeric field. */
    const NUMBER_FIELD = 'dedupeWindowMs';
    const NUMBER_MIN = 0;
    const NUMBER_MAX = 60000;

    /**
     * Subscribe to a snapshot source, preferring React's own external store.
     * @param {(listener: () => void) => () => void} subscribe - change notifications.
     * @param {() => any} getSnapshot - stable current value.
     * @returns {any} the current snapshot.
     */
    function useSnapshot(subscribe, getSnapshot) {
      if (typeof React.useSyncExternalStore === 'function') return React.useSyncExternalStore(subscribe, getSnapshot);
      const [value, setValue] = React.useState(getSnapshot);
      React.useEffect(() => {
        const off = subscribe(() => {
          setValue(() => getSnapshot());
        });
        setValue(() => getSnapshot());
        return off;
      }, [subscribe, getSnapshot]);
      return value;
    }

    /**
     * Build the page component for one form.
     * @param {{ t: (key: string) => string, form: any }} deps - locale reader and host form.
     * @returns {(props: { view?: string }) => any} the slot component.
     */
    function createPage({ t, form }) {
      const subscribe = (listener) => form.subscribe(listener);
      const getSnapshot = () => form.getSnapshot();

      return function DesktopNotifyPage(props) {
        const snapshot = useSnapshot(subscribe, getSnapshot);
        const [draft, setDraft] = React.useState({});
        const [draftRevision, setDraftRevision] = React.useState(undefined);
        const [saving, setSaving] = React.useState(false);
        const [failed, setFailed] = React.useState(false);
        const inputId = React.useId();

        const status = snapshot?.status;
        const value = snapshot?.value ?? undefined;
        const ready = status === 'ready' && value !== undefined && value !== null;
        const writable = ready && snapshot?.writable === true;

        if (props?.view === 'summary') return t('summary');

        const staged = ready ? { ...value, ...draft } : { ...draft };
        const changes = ready ? Object.keys(draft).filter((key) => draft[key] !== value[key]) : [];
        const dirty = changes.length > 0;
        const conflicted = dirty && draftRevision !== undefined && snapshot?.revision !== draftRevision;
        const number = staged[NUMBER_FIELD];
        const invalid = dirty && (!Number.isSafeInteger(Number(number)) || Number(number) < NUMBER_MIN || Number(number) > NUMBER_MAX);

        /** Stage one edit; the draft remembers the revision it was staged against. */
        const edit = (key, next) => {
          if (draftRevision === undefined) setDraftRevision(snapshot?.revision);
          setFailed(false);
          setDraft((previous) => ({ ...previous, [key]: next }));
        };
        const discard = () => {
          setDraft({});
          setDraftRevision(undefined);
          setFailed(false);
          setSaving(false);
        };
        const save = async () => {
          if (!writable || !dirty || invalid || conflicted || saving) return;
          setSaving(true);
          setFailed(false);
          const ops = changes.map((key) => ({ op: 'set', path: [key], value: key === NUMBER_FIELD ? Number(staged[key]) : staged[key] }));
          let accepted = false;
          try {
            accepted = await form.mutate(ops, draftRevision ?? snapshot?.revision);
          } catch {
            accepted = false;
          }
          setSaving(false);
          if (accepted) discard();
          else setFailed(true);
        };

        const style = h('style', { key: 'styles', 'data-plugin-css': PACKAGE }, CSS);

        if (status === 'loading') return h(React.Fragment, null, style, h('p', { className: 'dswnt-note' }, t('loading')));
        if (!ready) return h(React.Fragment, null, style, h('p', { className: 'dswnt-note' }, t('unavailable')));

        /** One switch row. */
        const renderSwitch = (row) => h(
          'div',
          { className: 'dswnt-row', key: row.key },
          h(
            'div',
            { className: 'dswnt-text' },
            h('span', { className: 'dswnt-label' }, t(row.label)),
            row.hint === undefined ? null : h('p', { className: 'dswnt-hint' }, t(row.hint)),
          ),
          h(
            'button',
            {
              type: 'button',
              role: 'switch',
              'aria-checked': staged[row.key] === true ? 'true' : 'false',
              'aria-label': t(row.label),
              className: 'dswnt-switch',
              disabled: !writable || saving,
              onClick: () => {
                edit(row.key, staged[row.key] !== true);
              },
            },
            h('span', { className: 'dswnt-knob' }),
          ),
        );

        return h(
          React.Fragment,
          null,
          style,
          h(
            'div',
            { className: 'dswnt-root' },
            ...SECTIONS.map((section) => h(
              'section',
              { className: 'dswnt-section', key: section.title },
              h('h3', { className: 'dswnt-heading' }, t(section.title)),
              ...section.rows.map(renderSwitch),
            )),
            h(
              'div',
              { className: 'dswnt-row' },
              h(
                'div',
                { className: 'dswnt-text' },
                h('label', { className: 'dswnt-label', htmlFor: inputId }, t('dedupeLabel')),
                h('p', { className: 'dswnt-hint' }, t('dedupeHint')),
              ),
              h(
                'div',
                { className: 'dswnt-number' },
                h('input', {
                  id: inputId,
                  type: 'number',
                  className: 'dswnt-input',
                  min: NUMBER_MIN,
                  max: NUMBER_MAX,
                  step: 1,
                  inputMode: 'numeric',
                  value: number === undefined ? '' : String(number),
                  disabled: !writable || saving,
                  onChange: (event) => {
                    const text = event.target.value;
                    edit(NUMBER_FIELD, text === '' ? '' : Number(text));
                  },
                }),
              ),
            ),
            invalid ? h('p', { className: 'dswnt-invalid', role: 'status' }, t('dedupeInvalid')) : null,
            conflicted ? h('p', { className: 'dswnt-error', role: 'status' }, t('conflict')) : null,
            failed ? h('p', { className: 'dswnt-error', role: 'alert' }, t('saveFailed')) : null,
            !writable ? h('p', { className: 'dswnt-note' }, t('readOnly')) : null,
            h('p', { className: 'dswnt-note' }, t('yamlOnly')),
            writable ? h(
              'div',
              { className: 'dswnt-footer' },
              h('button', {
                type: 'button',
                className: 'dswnt-button dswnt-primary',
                disabled: !dirty || invalid || conflicted || saving,
                onClick: save,
              }, saving ? t('saving') : t('save')),
              h('button', {
                type: 'button',
                className: 'dswnt-button',
                disabled: !dirty || saving,
                onClick: discard,
              }, t('discard')),
              h('span', { className: 'dswnt-spacer' }),
            ) : null,
          ),
        );
      };
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'uiWorkspace'],
      apply(ctx) {
        const t = ctx.locale.bind(LOCALE);
        ctx.effect(() => ctx.locale.register(LOCALE, { en, zh }), 'desktop-notify: dictionaries');

        const form = ctx.configForms.get(ENTRY_ID);
        const Page = createPage({ t, form });

        // The composer dock is session-scoped, so its props name the task this page
        // is showing. Report a change once, and render nothing: the Host uses it to
        // keep a focused window quiet for the task already on screen.
        let reported = '';
        function ActiveTaskReporter(props) {
          const sessionId = props?.sessionId;
          React.useEffect(() => {
            if (typeof sessionId !== 'string' || sessionId === '' || sessionId === reported) return;
            reported = sessionId;
            void fetch(ACTIVE_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId }),
            }).catch(() => {
              reported = '';
            });
          }, [sessionId]);
          return null;
        }
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'desktop-notify-active',
          order: 90,
        }, ActiveTaskReporter)), 'desktop-notify: active task reporter');

        // Click-through: the toast's protocol launch raises the window, and the Host
        // remembers which task that toast was about. Ask for that target once the
        // window regains focus and select the session; the route answers a single
        // time, so this cannot repeat or fight the user's own navigation.
        ctx.effect(() => {
          let asking = false;
          const ask = async () => {
            if (asking || typeof document === 'undefined' || !document.hasFocus()) return;
            asking = true;
            try {
              const response = await fetch(JUMP_ROUTE, { cache: 'no-store', headers: { accept: 'application/json' } });
              if (!response.ok) return;
              const body = await response.json();
              if (typeof body?.sessionId === 'string' && body.sessionId !== '') ctx.uiWorkspace.openSession(body.sessionId);
            } catch {
              /* navigation is best effort: a missing route must never break the page */
            } finally {
              asking = false;
            }
          };
          const onVisibility = () => {
            if (document.visibilityState === 'visible') void ask();
          };
          window.addEventListener('focus', ask);
          document.addEventListener('visibilitychange', onVisibility);
          return () => {
            window.removeEventListener('focus', ask);
            document.removeEventListener('visibilitychange', onVisibility);
          };
        }, 'desktop-notify: focus jump');

        // The page exists only while the Host serves this entry's form, so a
        // deployment that never loaded the row shows no trace of it.
        ctx.effect(() => ctx.configForms.whileServed([ENTRY_ID], () => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PACKAGE,
        }, Page))), 'desktop-notify: bundle configuration page');
      },
    };
  },
});
