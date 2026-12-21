/**
 * Minimal, dependency-free SMTP submission client.
 *
 * DSH Host plugins run in the Electron main process, so `node:tls` and
 * `node:net` are always available and no package has to be installed. The
 * client speaks just enough of RFC 5321 to deliver one HTML message through a
 * relay that requires AUTH (163.com uses AUTH LOGIN over implicit TLS on 465).
 *
 * Every step is transcripted so a failure can be reported to the user verbatim
 * instead of hiding behind "socket hang up".
 */

import { connect as tlsConnect } from 'node:tls'
import { connect as netConnect } from 'node:net'
import { randomBytes } from 'node:crypto'

/** One SMTP submission request. */
export class SmtpError extends Error {
  /**
   * @param {string} message - human readable failure with the server's own words.
   * @param {{ code?: number, stage?: string, transcript?: string[] }} [details] - protocol context.
   */
  constructor(message, details = {}) {
    super(message)
    this.name = 'SmtpError'
    this.code = details.code
    this.stage = details.stage
    this.transcript = details.transcript ?? []
  }
}

/** Encode one header value as an RFC 2047 base64 UTF-8 word when it is not plain ASCII. */
export function encodeHeader(value) {
  const text = String(value ?? '')
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`
}

/** Collect the address inside angle brackets when present. */
function bareAddress(address) {
  const match = /<([^>]+)>/.exec(String(address))
  return (match ? match[1] : String(address)).trim()
}

/** Guard against header injection through caller text. */
function singleLine(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim()
}

/** Split a display name and address for the envelope. */
function mailboxHeader(name, address) {
  const plain = bareAddress(address)
  if (name === undefined || name === '') return plain
  return `${encodeHeader(singleLine(name))} <${plain}>`
}

/**
 * Build one RFC 5322 message body, base64 encoding the HTML part so that no
 * byte sequence can be mistaken for the end-of-data marker.
 * @param {{ from: string, fromName?: string, to: string[], subject: string, text: string, html: string }} mail - composed message.
 * @returns {string} message ready for the DATA stage, without the final dot.
 */
export function buildMessage(mail) {
  const to = mail.to.map(address => mailboxHeader(undefined, address))
  const boundary = `dsh-mail-${randomBytes(8).toString('hex')}`
  const html64 = Buffer.from(mail.html, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')
  const text64 = Buffer.from(mail.text, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')
  const domain = bareAddress(mail.from).split('@')[1] ?? 'localhost'
  const headers = [
    `From: ${mailboxHeader(mail.fromName, mail.from)}`,
    `To: ${to.join(', ')}`,
    `Subject: ${encodeHeader(singleLine(mail.subject))}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${randomBytes(6).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    'X-Mailer: dsh-task-mail-notifier',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    text64,
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    html64,
    `--${boundary}--`,
    '',
  ]
  return headers.join('\r\n')
}

/**
 * One connection to an SMTP relay: greet, EHLO, AUTH, submit, quit.
 */
class SmtpSession {
  /**
   * @param {object} options - connection options.
   * @param {string} options.host - relay hostname.
   * @param {number} options.port - relay port.
   * @param {boolean} options.secure - implicit TLS when true.
   * @param {string} options.user - AUTH username.
   * @param {string} options.password - AUTH password or authorization code.
   * @param {number} options.timeoutMs - per-operation deadline.
   */
  constructor(options) {
    this.options = options
    this.transcript = []
    this.queue = []
    this.pending = []
    this.buffer = ''
    this.socket = undefined
  }

  /** Open the socket and resolve after the server greeting. */
  async open() {
    const { host, port, secure, timeoutMs } = this.options
    await new Promise((resolve, reject) => {
      const socket = secure
        ? tlsConnect({ host, port, servername: host }, resolve)
        : netConnect({ host, port }, resolve)
      this.socket = socket
      socket.setEncoding('utf8')
      socket.setTimeout(timeoutMs)
      socket.on('data', chunk => { this.consume(chunk) })
      socket.on('timeout', () => { reject(new SmtpError(`SMTP ${host}:${port} timed out after ${timeoutMs}ms`, { stage: 'connect', transcript: this.transcript })) })
      socket.on('error', error => { reject(new SmtpError(`SMTP ${host}:${port} connection failed: ${error.message}`, { stage: 'connect', transcript: this.transcript })) })
    })
    const greeting = await this.read(0)
    this.expect(greeting, 220, 'greeting')
    return greeting
  }

  /** Accumulate socket data into complete `NNN<sep>` replies. */
  consume(chunk) {
    this.buffer += chunk
    for (;;) {
      const index = this.buffer.indexOf('\r\n')
      if (index < 0) return
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      this.transcript.push(`S: ${line}`)
      this.queue.push(line)
      const waiter = this.pending.shift()
      if (waiter !== undefined) waiter()
    }
  }

  /**
   * Wait for the next complete reply. A reply is complete on `NNN ` (space) or
   * when the queue has a line for every continuation `NNN-` seen so far.
   * @param {number} index - position in the queue to start from.
   * @returns {Promise<{ code: number, lines: string[] }>} parsed reply.
   */
  async read(index) {
    while (this.queue.length <= index) {
      await new Promise(resolve => { this.pending.push(resolve) })
    }
    const lines = []
    let cursor = index
    for (;;) {
      while (this.queue.length <= cursor) await new Promise(resolve => { this.pending.push(resolve) })
      const line = this.queue[cursor++]
      lines.push(line)
      if (!/^\d{3}-/.test(line)) break
    }
    const code = Number.parseInt(lines[lines.length - 1].slice(0, 3), 10)
    this.consumed = cursor
    return { code, lines }
  }

  /**
   * Upgrade the plain connection in place after a 220 answer to STARTTLS.
   * The old socket's listeners are detached first: a raw socket that still
   * reports `data` while the TLS socket decrypts the same bytes corrupts every
   * reply that follows.
   */
  async upgrade(host) {
    const plain = this.socket
    const leftover = this.buffer
    this.buffer = ''
    plain.removeAllListeners('data')
    plain.removeAllListeners('error')
    plain.removeAllListeners('timeout')
    await new Promise((resolve, reject) => {
      const socket = tlsConnect({ socket: plain, servername: host }, resolve)
      this.socket = socket
      socket.setEncoding('utf8')
      socket.setTimeout(this.options.timeoutMs)
      socket.on('data', chunk => { this.consume(chunk) })
      socket.on('timeout', () => { reject(new SmtpError(`STARTTLS handshake timed out`, { stage: 'starttls', transcript: this.transcript })) })
      socket.on('error', error => { reject(new SmtpError(`STARTTLS handshake failed: ${error.message}`, { stage: 'starttls', transcript: this.transcript })) })
    })
    if (leftover !== '') this.consume(leftover)
  }

  /** Write one command line and wait for its reply. */
  async command(text, stage) {
    this.transcript.push(`C: ${stage === 'auth-user' || stage === 'auth-pass' ? '<redacted>' : text}`)
    this.socket.write(`${text}\r\n`)
    const reply = await this.read(this.queue.length)
    return reply
  }

  /** Throw unless the reply carries the expected code. */
  expect(reply, expected, stage) {
    const codes = Array.isArray(expected) ? expected : [expected]
    if (codes.includes(reply.code)) return reply
    throw new SmtpError(
      `SMTP ${stage} rejected with ${reply.code}: ${reply.lines.join(' | ')}`,
      { code: reply.code, stage, transcript: this.transcript },
    )
  }

  /** Authenticate, upgrading a plain connection with STARTTLS first when needed. */
  async auth() {
    let ehlo = this.expect(await this.command('EHLO dsh.local', 'ehlo'), 250, 'ehlo')
    if (this.options.secure !== true) {
      const advertised = ehlo.lines.join(' ').toUpperCase()
      if (advertised.includes('STARTTLS')) {
        this.expect(await this.command('STARTTLS', 'starttls'), 220, 'starttls')
        await this.upgrade(this.options.host)
        ehlo = this.expect(await this.command('EHLO dsh.local', 'ehlo'), 250, 'ehlo')
        this.transcript.push('* channel upgraded with STARTTLS')
      } else if (this.options.requireTls !== false) {
        throw new SmtpError(
          `SMTP ${this.options.host} does not advertise STARTTLS; refusing to send credentials over a cleartext channel`,
          { stage: 'starttls', transcript: this.transcript },
        )
      }
    }
    const mechanisms = ehlo.lines.join(' ').toUpperCase()
    if (mechanisms.includes('LOGIN')) {
      const start = await this.command('AUTH LOGIN', 'auth')
      if (start.code === 334) {
        const user = await this.command(Buffer.from(this.options.user, 'utf8').toString('base64'), 'auth-user')
        if (user.code !== 334) this.expect(user, 334, 'auth-user')
        const pass = await this.command(Buffer.from(this.options.password, 'utf8').toString('base64'), 'auth-pass')
        this.expect(pass, 235, 'auth-pass')
        return
      }
      this.expect(start, 235, 'auth')
      return
    }
    const plain = Buffer.from(`\u0000${this.options.user}\u0000${this.options.password}`, 'utf8').toString('base64')
    const reply = await this.command(`AUTH PLAIN ${plain}`, 'auth')
    this.expect(reply, 235, 'auth')
  }

  /** Submit one message to one or more recipients. */
  async submit(mail) {
    const envelopeFrom = bareAddress(mail.from)
    this.expect(await this.command(`MAIL FROM:<${envelopeFrom}>`, 'mail-from'), 250, 'mail-from')
    for (const recipient of mail.to) {
      this.expect(await this.command(`RCPT TO:<${bareAddress(recipient)}>`, 'rcpt-to'), [250, 251], 'rcpt-to')
    }
    this.expect(await this.command('DATA', 'data'), 354, 'data')
    const body = buildMessage(mail)
    this.transcript.push(`C: <message ${body.length} bytes>`)
    this.socket.write(`${body}\r\n.\r\n`)
    const accepted = this.expect(await this.read(this.queue.length), 250, 'message')
    return accepted
  }

  /** Best-effort QUIT; the message is already accepted at this point. */
  async close() {
    try {
      await this.command('QUIT', 'quit')
    } catch { /* the submission already has its answer */ }
    this.socket?.end()
  }
}

/**
 * Deliver one message.
 * @param {object} options - connection and message.
 * @returns {Promise<{ ok: true, accepted: string, transcript: string[] }>} delivery outcome.
 */
export async function sendMail(options) {
  const session = new SmtpSession({
    host: options.host,
    port: options.port,
    secure: options.secure !== false,
    requireTls: options.requireTls !== false,
    user: options.user,
    password: options.password,
    timeoutMs: options.timeoutMs ?? 20_000,
  })
  await session.open()
  await session.auth()
  const accepted = await session.submit({
    from: options.from ?? options.user,
    fromName: options.fromName,
    to: options.to,
    subject: options.subject,
    text: options.text,
    html: options.html,
  })
  await session.close()
  return { ok: true, accepted: accepted.lines.join(' '), transcript: session.transcript }
}