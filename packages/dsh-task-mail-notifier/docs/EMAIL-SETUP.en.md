# Point the notifier at another mailbox

The sidebar panel's **Mail account** row uses exactly this flow. There is a web version too: with DSH running,
open `http://127.0.0.1:<port>/dsh-task-mail-notifier/setup.html` (the panel's "Where do I get the app password?"
link goes there).

Short version: **an app password is not your login password**. It is a separate secret a mail provider issues to
third-party clients. It can send mail, cannot open your account, and can be revoked at any time.

---

## 1. 163 / 126 / yeah.net (NetEase)

1. Sign in at <https://mail.163.com>.
2. **Settings → POP3/SMTP/IMAP**.
3. Turn on **SMTP** (NetEase asks for one SMS confirmation).
4. The dialog shows an **authorization password** — about 16 characters, shown **once**. Copy it now.
5. Fill the panel: address `you@163.com`, that code, server `smtp.163.com`, port `465`, implicit TLS on
   (server/port/TLS are filled in automatically from the domain).
6. Press *Test with these settings*, then *Save* once the mail arrives.

> NetEase also calls it a "client authorization code" — same thing. Regenerating it invalidates the old one.

## 2. QQ Mail / Foxmail

1. Sign in at <https://mail.qq.com>.
2. **Settings → Account** (newer UI: **Account & Security → Security**).
3. Enable **SMTP** under the POP3/IMAP/SMTP services block.
4. You get an authorization code, again shown once.
5. Panel: `smtp.qq.com`, port `465`, implicit TLS on.

## 3. Gmail

Gmail never accepts the account password — you need an **app password**:

1. Turn on **2-Step Verification** first (<https://myaccount.google.com/security>); without it there is no app-password page.
2. Open <https://myaccount.google.com/apppasswords>, name it anything (`DSH`), generate the 16-character password.
3. Panel: `smtp.gmail.com`, port `465`, implicit TLS on.

> If the app-passwords page is unavailable, 2SV is off or the account is managed by a workspace admin who disabled SMTP.

## 4. Outlook / Hotmail / Live

1. Turn on 2-step verification, then create an **app password** at <https://account.microsoft.com/security>.
2. Panel: server `smtp.office365.com`, port `587`, **implicit TLS off** — port 587 starts plaintext and upgrades
   with STARTTLS, which the notifier does automatically (and it refuses to send in the clear if the upgrade fails).

## 5. Anything else (corporate, self-hosted, Aliyun, Sina, 139…)

You only need three numbers: **SMTP host**, **port**, **implicit TLS or not**.

- Port `465` → implicit TLS (checked). By far the most common.
- Port `587` or `25` → plaintext then STARTTLS (unchecked).
- Host is usually `smtp.<your-domain>`; never paste `https://` or a path.

Aliyun is `smtp.mxhichina.com:465`, Sina is `smtp.sina.com:465`, 139 is `smtp.139.com:465`. Otherwise look for the
provider's "client settings / POP3-SMTP-IMAP" help page.

---

## 6. Reading the self-test

| What you see | What it means | What to do |
| --- | --- | --- |
| "Test email sent in N ms" | The server accepted it (`250 Mail OK queued`); the rest is delivery and phone fetch | Check the inbox (and spam), then save |
| `535` | Wrong account or app password | Regenerate the code; make sure it is not the login password; Gmail/Outlook need an app password |
| `553` | Sender does not match the login | The mailbox field must be the account you log in with, not an alias |
| `554 DT:SPM` | NetEase scored it as spam | Try different content; check the recipient is not blocked |
| `ETIMEDOUT` / `ECONNREFUSED` | Cannot reach the server | Wrong host/port, or the network blocks 465 (office networks often block 25 and 465) |
| `certificate` / `self signed` | TLS certificate mismatch | Host name is wrong (certs are per host), or something is proxying |
| Spins forever | Server never answers | Try 587; check `%DSH_HOME%\logs\task-mail-notifier.jsonl` for `account/test-failed` |

## 7. Where it is stored

- An account saved from the panel lives in `%DSH_HOME%\task-mail-notifier\account.json`
  (default `C:\Users\<you>\.dsh\task-mail-notifier\account.json`). The app password is plaintext there — as sensitive
  as the copy in `cordis.patch.yml`, and readable by anyone who can read your profile.
- To fall back to the account from the config file: delete that file and restart DSH.
- Saving again overwrites it and takes effect immediately — the next mail uses the new mailbox, no restart.