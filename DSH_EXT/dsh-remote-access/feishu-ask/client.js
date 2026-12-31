window.__ModuleLoader__.load({
  id: '@local/dsh-feishu-ask',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'feishuAskSettings'
    const PACKAGE_NAME = '@local/dsh-feishu-ask'

    const zh = {
      eyebrow: '设置引导',
      title: '先完成飞书配置，再开始提问',
      intro: '导入插件只会安装 ask_feishu 工具。账号授权、长连接回调和本地桥接都需要在插件外完成，之后智能体才能向你发送交互卡片。',
      badge: '需完成外部配置',
      noticeTitle: '从哪里开始？',
      noticeBody: '本页是简要配置清单；完整命令、权限说明和排障步骤请打开「概述」标签页或查看包内 README。',
      'step1.title': '创建飞书自建应用',
      'step1.desc': '在飞书开发者后台创建企业自建应用并添加机器人能力，开通机器人发消息、卡片回调和卡片更新所需权限。',
      'step2.title': '建立 lark-cli 独立档案并授权',
      'step2.desc': '在独立的 lark-cli 档案 feishu-ask 中保存应用凭据，并完成一次用户授权（offline_access）。',
      'step3.title': '初始化并启动本地桥接',
      'step3.desc': '在终端运行以下命令。status 显示 listenerReady: true 即表示长连接监听已上线。',
      'step3.code': '$Plugin = \'<飞书问答插件安装目录>\'\nnode "$Plugin/src/cli.mjs" init --lark-profile feishu-ask\nnode "$Plugin/src/cli.mjs" start',
      'step4.title': '在飞书后台保存回调并发布',
      'step4.desc': '打开「事件与回调 → 回调配置」，选择「使用长连接接收回调」，添加「卡片回传交互」card.action.trigger，然后创建并发布应用版本。不要选择旧版 card.action.trigger_v1。',
      'step5.title': '发送测试卡片',
      'step5.desc': '在本会话中调用 ask_feishu，或运行 CLI 的 ask 命令。点击按钮或提交输入框后本地能收到回答，就说明配置成功。',
      missingScopes: '如果 lark-cli 报 missing_scopes，请按错误中的 console_url 到「权限管理」补权限，并重新发布应用版本。',
      footer: '运行时配置位于 %DSH_HOME%/feishu-ask/config.json；飞书应用凭据只保存在 lark-cli 的 feishu-ask 档案中。',
    }

    const en = {
      eyebrow: 'Setup guide',
      title: 'Connect Feishu before asking',
      intro: 'Importing the plugin only adds the ask_feishu tool. Account authorization, the long-connection callback, and the local bridge are configured outside this page before the agent can send you interactive cards.',
      badge: 'External setup required',
      noticeTitle: 'Start here',
      noticeBody: 'This tab is the short setup checklist. Open the Overview tab or the packaged README for full commands, permissions, and troubleshooting.',
      'step1.title': 'Create a Feishu self-built app',
      'step1.desc': 'In the Feishu Developer Console, create an enterprise self-built app, add the Bot capability, and grant permissions for sending messages, card callbacks, and card updates.',
      'step2.title': 'Authorize an isolated lark-cli profile',
      'step2.desc': 'Save the app credentials in the lark-cli profile named feishu-ask, then complete one user authorization for offline_access.',
      'step3.title': 'Initialize and start the local bridge',
      'step3.desc': 'Run these commands in a terminal. status reports listenerReady: true once the long-connection listener is online.',
      'step3.code': '$Plugin = \'<Feishu questions plugin install directory>\'\nnode "$Plugin/src/cli.mjs" init --lark-profile feishu-ask\nnode "$Plugin/src/cli.mjs" start',
      'step4.title': 'Enable the callback and publish',
      'step4.desc': 'Open Events & Callbacks → Callback Configuration, choose Use long connection to receive callbacks, add the Card action trigger callback card.action.trigger, and publish a new app version. Do not choose the legacy card.action.trigger_v1.',
      'step5.title': 'Send a test card',
      'step5.desc': 'Ask the agent to call ask_feishu in this session, or run the CLI ask command. Clicking a button or submitting the input confirms the setup.',
      missingScopes: 'If lark-cli reports missing_scopes, grant those permissions in the developer console using the console_url from the error and publish a new app version.',
      footer: 'Runtime configuration is stored in %DSH_HOME%/feishu-ask/config.json; Feishu app credentials stay only in the lark-cli feishu-ask profile.',
    }

    const css = `
.fa-setup { display: flex; flex-direction: column; gap: 16px; max-width: 760px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.55; }
.fa-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px 20px; }
.fa-head-main { flex: 1 1 360px; min-width: 0; }
.fa-eyebrow { margin-bottom: 4px; color: var(--dsw-alias-brand-primary); font-size: 12px; font-weight: 600; letter-spacing: .04em; }
.fa-title { margin: 0; font-size: 18px; font-weight: 600; line-height: 1.35; letter-spacing: -.01em; }
.fa-intro { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); }
.fa-badge { display: inline-flex; flex: none; align-items: center; gap: 6px; padding: 4px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; }
.fa-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-warn-primary); }
.fa-notice { padding: 12px 14px; border: 1px solid var(--dsw-alias-border-l1); border-left: 3px solid var(--dsw-alias-brand-primary); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.fa-notice strong { font-weight: 600; }
.fa-notice p { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); }
.fa-steps { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.fa-step { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 10px; align-items: start; padding: 12px 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.fa-num { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-brand-primary); font-size: 12px; font-weight: 600; }
.fa-step-title { font-weight: 600; }
.fa-step-desc { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); }
.fa-code { margin: 9px 0 0; padding: 9px 10px; overflow-wrap: anywhere; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 12px; line-height: 1.55; white-space: pre-wrap; }
.fa-hint { margin: 0; padding: 2px 14px 0; color: var(--dsw-alias-state-warn-primary); }
.fa-foot { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
`

    function Step({ number, title, description, code }) {
      return h(
        'li',
        { className: 'fa-step' },
        h('span', { className: 'fa-num', 'aria-hidden': true }, String(number)),
        h(
          'div',
          null,
          h('div', { className: 'fa-step-title' }, title),
          h('p', { className: 'fa-step-desc' }, description),
          code ? h('pre', { className: 'fa-code' }, code) : null,
        ),
      )
    }

    function SetupSettings(props) {
      const { subject, t } = props
      if (!subject || subject.kind !== 'bundle' || !subject.pkg || subject.pkg.name !== PACKAGE_NAME) return null
      const step = (number, key, withCode) => h(Step, {
        key,
        number,
        title: t(`step${number}.title`),
        description: t(`step${number}.desc`),
        ...(withCode ? { code: t(`step${number}.code`) } : {}),
      })
      return h(
        'section',
        { className: 'fa-setup', 'aria-labelledby': 'fa-setup-title' },
        h('style', null, css),
        h(
          'header',
          { className: 'fa-head' },
          h(
            'div',
            { className: 'fa-head-main' },
            h('div', { className: 'fa-eyebrow' }, t('eyebrow')),
            h('h2', { className: 'fa-title', id: 'fa-setup-title' }, t('title')),
            h('p', { className: 'fa-intro' }, t('intro')),
          ),
          h('span', { className: 'fa-badge' }, h('span', { className: 'fa-dot', 'aria-hidden': true }), t('badge')),
        ),
        h('div', { className: 'fa-notice' }, h('strong', null, t('noticeTitle')), h('p', null, t('noticeBody'))),
        h(
          'ol',
          { className: 'fa-steps' },
          step(1, 'create-app'),
          step(2, 'authorize-profile'),
          step(3, 'start-bridge', true),
          step(4, 'enable-callback'),
          step(5, 'test-card'),
        ),
        h('p', { className: 'fa-hint' }, t('missingScopes')),
        h('p', { className: 'fa-foot' }, t('footer')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'feishu-ask: settings locale')
        ctx.slots.inject('plugins.bundle.settings', () => ctx.slots.register({
          name: 'plugins.bundle.settings',
          id: 'feishu-ask-setup',
          order: 100,
          locale: NS,
        }, SetupSettings))
      },
    }
  },
})
