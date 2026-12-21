# Task mail notifier

Mails the outcome of every finished turn over SMTP, so a long task tells your phone when it is done.
Defaults to 163.com submission (`smtp.163.com:465`, implicit TLS); any relay works through config.

## What arrives

| Field | Content |
| --- | --- |
| Badge | ✅ completed / ⏸️ waiting on you / ❌ failed / ⚠️ token limit / ⏹️ aborted |
| Session | Session title, falling back to your first request |
| Note | Why the turn ended, with error code and HTTP status when it failed |
| Model | e.g. `qwen-token-plan-cn/deepseek-v4.1-flash` |
| Duration | Wall-clock time of the turn |
| Tool calls | How many tool invocations the turn made |
| Finished / cwd / session id | Enough to find the same session again |
| Your request | Last text you typed yourself (injected context is ignored) |
| Answer tail | End of the model's final message, so the conclusion comes first |

Both a plain-text and an HTML part are delivered, so phone clients and watch notifications render fine.

## The sidebar switch

A "Notifications" row sits at the sidebar foot, beside Settings. Opening it shows one small panel:

- **Mail reminders** — click to stop sending mails for finished turns, click again to resume. The choice is
  stored in `%DSH_HOME%\task-mail-notifier\state.json` and survives a restart.
- **Skip chat-app sessions** — turns started from an IM bridge (dsh-im and friends) send no mail, because the
  answer already went back to the chat window. On by default. Detection looks at the session working directory
  (`%DSH_HOME%\im\*` and `~\.dsh-im\*` by default, regex configurable), not at the message source: the host
  reports both the browser and an IM bridge as `kind: 'user'`.
- **Task-end chime** — controls whether `dsh-whale-widget` plays its task-end sound. It writes the widget's own
  setting (`taskEnd.on` through `/dsh-whale/usage-settings.json`) and also flips a runtime gate, so it goes
  quiet immediately instead of on the next reload.
- **Send a test email** — sends one mail with the current config, so you can verify the authorization code and
  network without waiting for a real turn.
- **Mail account** › — opens a second view where you can change the sending mailbox (next section).

The row collapses to an icon when the sidebar becomes a rail, and the chime row disappears entirely when the
whale widget is not installed. The panel re-reads the truth every 10 seconds, and its responses carry the
recipients and a `hasPassword` flag but never the authorization code itself.

## Changing the sending mailbox

The **Mail account** row opens a small form: mailbox address, authorization code (`type=password`, empty means
"keep the stored one"), recipients, plus SMTP host / port / implicit-TLS folded under **Advanced**. Typing a
domain fills in the server automatically (12 presets, including 163, QQ, Gmail and Outlook). Two buttons:

- **Save** — validates, writes `%DSH_HOME%\task-mail-notifier\account.json` (mode 0600), and swaps the live
  transport in memory. The next mail leaves from the new mailbox; no `cordis.patch.yml` edit, no restart.
- **Test these settings** — sends one real mail with the **unsaved** draft, so a bad password surfaces the
  server's own words (`535`, `553`, `ETIMEDOUT`) before anything is stored.

Changing the address while leaving the code blank is refused ("a new address needs its own authorization code"):
reusing the old one only earns a `535`. `account.json` wins over `host`/`user`/`password` from the config; delete
it and restart to fall back. The tutorial at `/dsh-task-mail-notifier/setup.html` (the panel's "Where do I get the
app password?" link) walks through each provider, the ports, and the error codes; the repository copy is
[`EMAIL-SETUP.en.md`](EMAIL-SETUP.en.md).

That row's subtitle comes from `/account.json`, which only exists from 1.4.0 on. While the host half is still the
old process the endpoint answers 404, so the panel falls back to the recipient from `state.json` and shows
"Configured: …" instead of claiming nothing is set up; pressing *Save* in that state says the host side needs a
restart. The account is intact — only the other half of the plugin is behind.

## When it stays quiet

- **Quiet window** (`settleMs`, 3s by default): if you send another message inside it, the task is not over
  and the mail is cancelled. It is tunable at runtime — write `{"settleMs":1000}` (or `0`) into
  `state.json` and the next turn obeys it, no restart. Each `sent` log line carries `waitedMs`
  (the window), `latencyMs` (window + delivery) and `smtpMs` (the SMTP transaction alone).
- **Short turns** (`minTurnMs`, 4s): small talk does not buzz you.
- **Cooldown and quota**: one mail per session per 60s, at most 12 per hour overall.
- **Subagent turns**: only the parent session mails, so delegated work never floods you.
- **IM sessions** (`skipIm`, on by default): a turn started from a chat bridge stays quiet — the answer is
  already in the chat window. Identified by the session's working directory, since dsh-im gives every channel
  its own (`[/\\](\.dsh[/\\]im|\.dsh-im)([/\\]|$)` by default).
- **Reasons outside `notifyOn`**: completion, waiting, failure, and token limit only by default.
- **Startup**: silent. `notifyOnStart` defaults to `false`, and even when turned on, one successful
  announcement writes `startup-announced.json` so restarts and new windows never repeat it. Use the
  sidebar's "send a test mail" to check the configuration instead.

## Configuration

Edit the bundle's own `cordis.patch.yml`, or override any field from the profile patch with the same
`id: task-mail-notifier`. Only three keys are required: `user`, `password` (an app/authorization code, not
the account password), and `to`.

- `host` / `port` / `secure`: 465 uses `secure: true`; 587 or 25 use `secure: false` and the client
  upgrades with STARTTLS, failing loudly instead of sending credentials in the clear.
- `notifyOn`: add `aborted`, `interrupted`, or `forked` to hear about cancelled turns too.
- `excerptChars` / `includePrompt`: how much of the conversation travels with the mail.
- `dryRun: true`: log the mail without sending it.
- `passwordEnv` / `passwordFile`: keep the authorization code out of the config file.
- `accountFile`: where a mailbox saved from the panel is stored (default
  `%DSH_HOME%\task-mail-notifier\account.json`); it overrides `host`/`user`/`password` at startup.

## Reliability

Failed sends retry twice (1.5s, 6s backoff); a mail that still fails is queued in
`%DSH_HOME%\task-mail-notifier\pending.jsonl` and retried on the next start (up to 5 per start). Every step
is logged to `%DSH_HOME%\logs\task-mail-notifier.jsonl`, rotated past 4 MiB. README.md maps the common
failures (535 bad code, 553 sender mismatch, 554 spam verdict, ETIMEDOUT blocked port).

## Scope

A host half that sends mail and stores state, plus a client half that only adds the sidebar row and its five
control endpoints (`state.json`, `test.json`, `account.json`, `account/test.json`, `setup.html`). No tool is
registered and no model request is intercepted or rewritten. It reads the durable session event stream
(`turn/start`, `user/message`, `assistant/message`, `tool/call`, `request/context`, `session/title`, `turn/end`),
folds a per-session snapshot, and appends nothing. The only outbound traffic is the mail to your own mailbox,
and it carries your latest request plus the answer tail — set
`includePrompt: false` and lower `excerptChars` to keep that local. With `patchWhaleVoice: true` (the default)
it inserts one guard into the whale widget's `assets/whale-widget.js` and keeps a `.orig` backup;
`node tools\patch-whale.mjs --revert` restores the file, or set the flag to `false` to leave it untouched.
Disabling the bundle disposes every listener, timer, route, and socket.
