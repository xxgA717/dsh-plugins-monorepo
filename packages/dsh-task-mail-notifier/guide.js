/**
 * `GET /dsh-task-mail-notifier/setup.html` 渲染的那一页教程。
 *
 * 为什么在插件里再写一遍：面板只有 276px 宽，塞不下「去哪一页点哪个开关」；
 * 而仓库里的 `docs/EMAIL-SETUP.zh.md` 用户在 DSH 里点不到。所以教程同时以
 * 两种形式存在 —— 浏览器里点开就看，仓库里可 diff。文案改动请两边一起改。
 */

const STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 40px 20px 72px;
    background: var(--bg, #f6f7f9); color: var(--fg, #1d2129);
    font: 15px/1.7 -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  }
  main { max-width: 760px; margin: 0 auto; }
  h1 { font-size: 24px; line-height: 1.3; margin: 0 0 6px; }
  p.lead { margin: 0 0 28px; color: #5b6472; }
  section {
    margin: 0 0 18px; padding: 18px 20px; border-radius: 14px;
    background: var(--card, #fff); box-shadow: 0 1px 2px rgba(16, 24, 40, .06), 0 8px 24px rgba(16, 24, 40, .05);
  }
  h2 { font-size: 16px; margin: 0 0 10px; }
  h3 { font-size: 14px; margin: 16px 0 6px; color: #333c4a; }
  ol, ul { margin: 0; padding-left: 22px; }
  li { margin: 4px 0; }
  code, kbd {
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 13px;
    padding: 1px 5px; border-radius: 5px; background: rgba(120, 132, 150, .14);
  }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; background: #eaf2ff; color: #2350b8; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { padding: 7px 10px; border-bottom: 1px solid rgba(120, 132, 150, .18); text-align: left; vertical-align: top; }
  th { font-weight: 600; color: #47505f; }
  .tip { border-left: 3px solid #f0b429; padding: 8px 12px; margin: 12px 0 0; background: rgba(240, 180, 41, .09); border-radius: 0 8px 8px 0; font-size: 14px; }
  footer { margin-top: 26px; color: #6b7280; font-size: 13px; }
  a { color: #2350b8; }
`

const BODY = `
  <h1>给任务提醒配一个邮箱</h1>
  <p class="lead">需要三样东西：一个邮箱地址、它的 <strong>授权码</strong>（不是登录密码）、一个收件地址。填进侧边栏「任务提醒 → 邮箱账号」就行，不用重启。</p>

  <section>
    <h2>1. 先弄清「授权码」是什么</h2>
    <p>邮箱的 SMTP 服务不接受你的登录密码，只接受一串专门发给「第三方客户端」的密码 —— 这就是授权码。它有两个好处：</p>
    <ul>
      <li>泄露了也只影响发信，改一下就能作废，不用改登录密码；</li>
      <li>多数邮箱在开启 SMTP 时<strong>才</strong>生成它，等于顺手确认了一次「这台设备允许发信」。</li>
    </ul>
    <p class="tip">授权码通常只显示一次，生成后先粘到记事本里，再填进面板。</p>
  </section>

  <section>
    <h2>2. 163 / 126 / yeah.net</h2>
    <ol>
      <li>浏览器打开 <a href="https://mail.163.com" target="_blank" rel="noreferrer">mail.163.com</a> 并登录；</li>
      <li>顶部「设置」→「POP3/SMTP/IMAP」；</li>
      <li>把 <strong>SMTP 服务</strong> 打开（会要求手机短信验证一次）；</li>
      <li>点「新增授权密码」，按提示验证后得到一串字符 —— 那就是授权码；</li>
      <li>服务器填 <code>smtp.163.com</code>，端口 <code>465</code>，加密开；126 / yeah.net 分别是 <code>smtp.126.com</code> / <code>smtp.yeah.net</code>，端口同样是 465。</li>
    </ol>
  </section>

  <section>
    <h2>3. QQ 邮箱 / Foxmail</h2>
    <ol>
      <li>打开 <a href="https://mail.qq.com" target="_blank" rel="noreferrer">mail.qq.com</a> →「设置」→「账号」；</li>
      <li>找到「POP3/IMAP/SMTP 服务」，开启 <strong>IMAP/SMTP 服务</strong>；</li>
      <li>按提示发一条短信，页面会给出一串 16 位授权码；</li>
      <li>服务器 <code>smtp.qq.com</code>，端口 <code>465</code>，加密开。Foxmail 邮箱用同一个服务器和授权码。</li>
    </ol>
  </section>

  <section>
    <h2>4. Gmail</h2>
    <ol>
      <li>先给 Google 账号开启<strong>两步验证</strong>（没开就没有应用专用密码）；</li>
      <li>进 <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">应用专用密码</a>，新建一个，名字随便写；</li>
      <li>得到 16 位密码（去掉空格），填进「授权码」；</li>
      <li>服务器 <code>smtp.gmail.com</code>，端口 <code>465</code>，加密开。国内网络可能连不上 465，能连外网再用这个。</li>
    </ol>
  </section>

  <section>
    <h2>5. Outlook / Hotmail / Live</h2>
    <ol>
      <li>进 <a href="https://account.microsoft.com/security" target="_blank" rel="noreferrer">账号安全</a> →「高级安全选项」；</li>
      <li>创建<strong>应用密码</strong>，那串就是授权码；</li>
      <li>服务器 <code>smtp.office365.com</code>，端口 <code>587</code>，<strong>加密关</strong>（这个端口是先明文再 STARTTLS，插件会自动升级）。</li>
    </ol>
  </section>

  <section>
    <h2>6. 别的邮箱</h2>
    <p>面板里填地址时会按域名自动带出服务器；带不出来就自己查一下「<em>邮箱域名 + SMTP 服务器</em>」，一般长这样：</p>
    <ul>
      <li>端口 <code>465</code> → 连上就是 TLS（加密开）；</li>
      <li>端口 <code>587</code> / <code>25</code> → 先明文再 STARTTLS（加密关，插件会强制升级）。</li>
    </ul>
  </section>

  <section>
    <h2>7. 填进面板，然后自检</h2>
    <ol>
      <li>侧边栏底部点「📬 任务提醒」；</li>
      <li>点「邮箱账号」那一行，进入表单；</li>
      <li>填地址 → 授权码（留空表示不改）→ 收件人（默认就是你自己）；</li>
      <li>点「保存」：写盘，并立刻换成新账号，下一封信就走它；</li>
      <li>回主面板点「发送测试邮件」，收到就说明授权码和网络都通。</li>
    </ol>
    <p class="tip">保存后账号写在 <code>%DSH_HOME%\\task-mail-notifier\\account.json</code>（明文授权码，仅本机用户可读）。清空这个文件就退回插件配置里的账号。</p>
  </section>

  <section>
    <h2>8. 自检失败时对号入座</h2>
    <table>
      <thead><tr><th>报错</th><th>原因</th><th>怎么办</th></tr></thead>
      <tbody>
        <tr><td><code>535 authentication failed</code></td><td>填的是登录密码，或 SMTP 服务没开</td><td>回去生成授权码；确认 SMTP 已启用</td></tr>
        <tr><td><code>553 Mail from must equal authorized user</code></td><td>「发件地址」和登录账号不一致</td><td>清空发件地址让它等于登录账号（163 / QQ 都这么要求）</td></tr>
        <tr><td><code>554 DT:SPM</code></td><td>被 163 判定为垃圾邮件</td><td>把收件人写全、别群发，隔几分钟再试</td></tr>
        <tr><td><code>ETIMEDOUT</code> / <code>ECONNREFUSED</code></td><td>端口被网络挡住</td><td>换 465；公司网 / 校园网常封 25 与 587</td></tr>
        <tr><td><code>certificate</code> / <code>self signed</code></td><td>中间设备劫持了 TLS</td><td>换网络，或别用需要登录的公共 WiFi</td></tr>
        <tr><td>一直转圈</td><td>服务器不回话</td><td>确认端口填的是数字、服务器没带 <code>https://</code></td></tr>
      </tbody>
    </table>
  </section>

  <footer>这份教程属于 dsh-task-mail-notifier 插件；面板里改的账号只影响本机的 DSH 提醒，不会动你邮箱里的任何设置。</footer>
`

/** 渲染整页（内联样式，不依赖任何外部资源）。 */
export function renderGuide() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>给任务提醒配一个邮箱 · dsh-task-mail-notifier</title>
<style>${STYLE}</style>
</head>
<body><main>${BODY}</main></body>
</html>`
}