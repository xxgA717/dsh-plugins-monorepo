/**
 * aliyun.js 的单元测试 + 「配了 AccessKey 之后宿主真的会去查」的联调测试。
 *
 * 全程用假 fetch：不碰真网络，也不会用到谁的密钥。阿里云 RPC 的原始响应是
 * PascalCase（`Data.CashCoupon[].NominalValue`），这里两种大小写都测一遍。
 */

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ENDPOINTS, couponState, fetchAliyun, normalizeCoupons, parseAliyunTime, percentEncode, pickCoupon, signParams, signedQuery } from '../aliyun.js'

const home = mkdtempSync(join(tmpdir(), 'student-perks-aliyun-'))
process.env.DSH_HOME = home
const perks = await import('../index.js')

after(() => { rmSync(home, { recursive: true, force: true }) })

const now = new Date(2026, 10, 19, 12, 0, 0).getTime()
const DAY = 86_400_000

/** 阿里云真实返回的余额体（PascalCase）。 */
function balanceBody() {
  return {
    RequestId: 'r-balance',
    Success: true,
    Code: 'Success',
    Data: {
      AvailableAmount: '12.34',
      AvailableCashAmount: '10.00',
      CreditAmount: '0.00',
      MybankCreditAmount: '0.00',
      Currency: 'CNY',
      QuotaLimit: '0.00',
    },
  }
}

/** 阿里云真实返回的券体（PascalCase），含一张学生券和一张过期小券。 */
function couponBody() {
  return {
    RequestId: 'r-coupon',
    Success: true,
    Code: 'Success',
    Data: {
      CashCoupon: [
        {
          CashCouponId: 111,
          CashCouponNo: 'CPN-OLD',
          NominalValue: '50',
          Balance: '50',
          Status: 'Expired',
          Description: '老券',
          EffectiveTime: '2024-01-01T00:00:00Z',
          ExpiryTime: '2025-01-01T00:00:00Z',
        },
        {
          CashCouponId: 222,
          CashCouponNo: 'CPN-STUDENT',
          NominalValue: '300',
          Balance: '300',
          Status: 'Available',
          Description: '高校学生 300 元无门槛券',
          ApplicableProducts: '全部按量付费产品',
          EffectiveTime: '2026-01-20T00:00:00Z',
          ExpiryTime: '2027-01-20T00:00:00Z',
        },
      ],
    },
  }
}

/** 假 fetch：按 URL 里的 Action 回答，并记下 querystring。 */
function fakeAliyun({ fail } = {}) {
  const calls = []
  const impl = async (url) => {
    const text = String(url)
    const query = new URL(text).searchParams
    calls.push({ url: text, action: query.get('Action'), accessKeyId: query.get('AccessKeyId'), signature: query.get('Signature') })
    if (fail === query.get('Action')) {
      return {
        ok: false,
        status: 403,
        async text() {
          return JSON.stringify({ Code: 'InvalidAccessKeyId.NotFound', Message: 'Specified access key is not found.', RequestId: 'r-error' })
        },
      }
    }
    const body = query.get('Action') === 'QueryAccountBalance' ? balanceBody() : couponBody()
    return { ok: true, status: 200, async text() { return JSON.stringify(body) } }
  }
  impl.calls = calls
  return impl
}

// ── 签名 ────────────────────────────────────────────────────────────

test('percentEncode 按阿里云要求转义 + * ~ 与空格', () => {
  assert.equal(percentEncode('a b'), 'a%20b')
  assert.equal(percentEncode('a+b'), 'a%2Bb')
  assert.equal(percentEncode('a*b'), 'a%2Ab')
  assert.equal(percentEncode('a~b'), 'a~b')
  assert.equal(percentEncode('/'), '%2F')
})

test('signParams 是 排序 → GET&%2F&enc(query) → HMAC-SHA1(secret&)', () => {
  const params = { AccessKeyId: 'AKID', Action: 'QueryCashCoupons', Format: 'JSON', Version: '2017-12-14' }
  const got = signParams({ params, secret: 'SECRET' })
  const canonical = ['AccessKeyId=AKID', 'Action=QueryCashCoupons', 'Format=JSON', 'Version=2017-12-14'].join('&')
  const stringToSign = `GET&%2F&${percentEncode(canonical)}`
  const expected = createHmac('sha1', 'SECRET&').update(stringToSign, 'utf8').digest('base64')
  assert.equal(got, expected)
  // 参数顺序不影响签名
  const reversed = signParams({ params: { Version: '2017-12-14', Format: 'JSON', Action: 'QueryCashCoupons', AccessKeyId: 'AKID' }, secret: 'SECRET' })
  assert.equal(reversed, got)
})

test('signedQuery 带齐公共参数、秒级时间戳与 Signature', () => {
  const query = signedQuery({
    action: 'QueryAccountBalance',
    accessKeyId: 'AKID',
    accessKeySecret: 'SECRET',
    now: new Date(Date.UTC(2026, 10, 19, 3, 4, 5, 678)),
    nonce: 'nonce-1',
  })
  const parsed = new URLSearchParams(query)
  assert.equal(parsed.get('Action'), 'QueryAccountBalance')
  assert.equal(parsed.get('Version'), '2017-12-14')
  assert.equal(parsed.get('SignatureMethod'), 'HMAC-SHA1')
  assert.equal(parsed.get('SignatureVersion'), '1.0')
  assert.equal(parsed.get('Timestamp'), '2026-11-19T03:04:05Z')
  assert.equal(parsed.get('SignatureNonce'), 'nonce-1')
  assert.equal(parsed.get('Format'), 'JSON')
  assert.ok(parsed.get('Signature') !== null)
  // 查询串按参数名升序
  const keys = query.split('&').map((pair) => pair.split('=')[0])
  assert.deepEqual(keys, [...keys].sort())
})

// ── 解析 ────────────────────────────────────────────────────────────

test('parseAliyunTime / couponState 认阿里云那几种写法', () => {
  assert.equal(parseAliyunTime('2027-01-20T00:00:00Z'), Date.UTC(2027, 0, 20))
  assert.equal(parseAliyunTime(''), null)
  assert.equal(parseAliyunTime(undefined), null)
  assert.equal(parseAliyunTime('not-a-date'), null)
  assert.equal(couponState('Available'), 'available')
  assert.equal(couponState('Expired'), 'expired')
  assert.equal(couponState('Cancelled'), 'cancelled')
  assert.equal(couponState(''), 'unknown')
})

test('normalizeCoupons 读 PascalCase、算剩余天数、可用的排前面', () => {
  const coupons = normalizeCoupons(couponBody(), now)
  assert.equal(coupons.length, 2)
  const student = coupons[0]
  assert.equal(student.amount, 300)
  assert.equal(student.balance, 300)
  assert.equal(student.state, 'available')
  assert.equal(student.no, 'CPN-STUDENT')
  assert.equal(student.note, '高校学生 300 元无门槛券')
  assert.equal(student.daysLeft, Math.ceil((Date.UTC(2027, 0, 20) - now) / DAY))
  assert.equal(coupons[1].state, 'expired') // 过期券排后面
})

test('normalizeCoupons 也吃 camelCase，坏数据不炸', () => {
  const coupons = normalizeCoupons({
    data: { cashCoupon: [{ cashCouponId: 1, nominalValue: '10', balance: '10', status: 'Available', expiryTime: '2026-12-01T00:00:00Z', description: '' }] },
  }, now)
  assert.equal(coupons.length, 1)
  assert.equal(coupons[0].amount, 10)
  assert.equal(coupons[0].daysLeft, Math.ceil((Date.UTC(2026, 11, 1) - now) / DAY))
  assert.deepEqual(normalizeCoupons({ data: { cashCoupon: 'oops' } }, now), [])
  assert.deepEqual(normalizeCoupons(null, now), [])
})

test('pickCoupon 优先可用且面额等于 300 的那张，再看最早到期', () => {
  const coupons = normalizeCoupons({
    Data: {
      CashCoupon: [
        { NominalValue: '100', Balance: '100', Status: 'Available', ExpiryTime: '2026-12-01T00:00:00Z' },
        { NominalValue: '300', Balance: '300', Status: 'Available', ExpiryTime: '2027-08-01T00:00:00Z' },
        { NominalValue: '300', Balance: '300', Status: 'Available', ExpiryTime: '2027-01-01T00:00:00Z' },
      ],
    },
  }, now)
  assert.equal(pickCoupon(coupons, 300).expiresAt, Date.UTC(2027, 0, 1))
  assert.equal(pickCoupon([], 300), null)
  const onlyExpired = normalizeCoupons({ Data: { CashCoupon: [{ NominalValue: '5', Balance: '0', Status: 'Expired' }] } }, now)
  assert.equal(pickCoupon(onlyExpired, 300).state, 'expired')
})

// ── 网络 ────────────────────────────────────────────────────────────

test('fetchAliyun 并行查钱和券，AccessKeyId 进 querystring', async () => {
  const impl = fakeAliyun()
  const result = await fetchAliyun({ accessKeyId: 'AKID-TEST', accessKeySecret: 'SECRET', fetchImpl: impl })
  assert.deepEqual(impl.calls.map((call) => call.action).sort(), ['QueryAccountBalance', 'QueryCashCoupons'])
  assert.equal(impl.calls[0].accessKeyId, 'AKID-TEST')
  assert.ok(impl.calls.every((call) => call.signature !== null))
  assert.ok(impl.calls.every((call) => call.url.startsWith(ENDPOINTS.cn)))
  assert.equal(result.cash.available, '12.34')
  assert.equal(result.cash.cash, '10.00')
  assert.equal(result.cash.currency, 'CNY')
  assert.equal(result.coupon.amount, 300)
  assert.deepEqual(result.errors, [])
})

test('fetchAliyun 一个接口失败不影响另一个，错误进 errors', async () => {
  const impl = fakeAliyun({ fail: 'QueryCashCoupons' })
  const result = await fetchAliyun({ accessKeyId: 'AKID-TEST', accessKeySecret: 'SECRET', fetchImpl: impl })
  assert.equal(result.cash.available, '12.34')
  assert.deepEqual(result.coupons, [])
  assert.equal(result.coupon, null)
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0], /AliyunBSSReadOnlyAccess/)
})

test('callBss 缺 AccessKey 直接拒绝，不发请求', async () => {
  const impl = fakeAliyun()
  const result = await fetchAliyun({ accessKeyId: '', accessKeySecret: 'SECRET', fetchImpl: impl }); assert.equal(result.cash, null); assert.match(result.errors.join(' '), /AccessKey/)
  assert.equal(impl.calls.length, 0)
})

// ── 串起来：宿主真的会去阿里云查 ─────────────────────────────────────

test('createHost 配了 AccessKey 后 snapshot.aliyun 用接口数据', async () => {
  const aliyunImpl = fakeAliyun()
  const impl = async (url, init) => {
    const text = String(url)
    if (text.includes('api.deepseek.com')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '8.88', granted_balance: '0.00', topped_up_balance: '8.88' }] })
        },
      }
    }
    return aliyunImpl(url, init)
  }
  impl.aliyun = aliyunImpl
  const cfg = perks.normalizeConfig({ stateFile: join(home, 'api-state', 'state.json'), aliyunAccessKeyId: 'AKID-HOST', aliyunAccessKeySecret: 'SECRET-HOST', apiKey: 'sk-test-000000000000' })
  const host = perks.createHost(cfg, { fetchImpl: impl, logger: { warn() {} } })
  const snapshot = await host.refresh({ force: true })

  assert.equal(snapshot.aliyun.configured, true)
  assert.equal(snapshot.aliyun.source, 'api')
  assert.equal(snapshot.aliyun.amount, 300)
  assert.equal(snapshot.aliyun.claimed, true)
  assert.equal(snapshot.aliyun.expiresAt, '2027-01-20')
  assert.equal(snapshot.aliyun.daysLeft, Math.ceil((Date.UTC(2027, 0, 20) - snapshot.now) / DAY))
  assert.equal(snapshot.aliyun.cash.available, '12.34')
  assert.equal(snapshot.aliyun.coupons.length, 2)
  assert.equal(snapshot.aliyun.keySource, 'config')
  assert.equal(snapshot.deepseek.total, '8.88')
  // 密钥不出现在快照里
  assert.ok(!JSON.stringify(snapshot).includes('SECRET-HOST'))
  assert.ok(!JSON.stringify(snapshot).includes('AKID-HOST'))
  host.stop()
})

test('阿里云接口挂了：保留旧数字 + 记 error，仍标 configured', async () => {
  const stateFile = join(home, 'api-error', 'state.json')
  const cfg = perks.normalizeConfig({ stateFile, aliyunAccessKeyId: 'AKID-X', aliyunAccessKeySecret: 'SECRET-X' })
  const good = perks.createHost(cfg, { fetchImpl: fakeAliyun(), logger: { warn() {} } })
  await good.refresh({ force: true })
  good.stop()

  const failing = async () => ({
    ok: false,
    status: 500,
    async text() { return JSON.stringify({ Code: 'InternalError', Message: 'boom', RequestId: 'r' }) },
  })
  const host = perks.createHost(cfg, { fetchImpl: failing, logger: { warn() {} } })
  const snapshot = await host.refresh({ force: true })
  assert.equal(snapshot.aliyun.source, 'api') // 旧缓存还在
  assert.equal(snapshot.aliyun.cash.available, '12.34')
  assert.equal(snapshot.aliyun.configured, true)
  assert.match(snapshot.aliyun.error, /阿里云接口返回 HTTP 500/)
  host.stop()
})

test('setAliyun 存 AccessKey 后立刻查一次，清除后退回手动', async () => {
  const impl = fakeAliyun()
  const cfg = perks.normalizeConfig({ stateFile: join(home, 'api-set', 'state.json') })
  const host = perks.createHost(cfg, { fetchImpl: impl, logger: { warn() {} } })

  const saved = await host.setAliyun({ accessKeyId: 'AKID-NEW', accessKeySecret: 'SECRET-NEW' })
  assert.equal(saved.aliyun.configured, true)
  assert.equal(saved.aliyun.cash.available, '12.34')
  assert.ok(impl.calls.length >= 2)

  const cleared = await host.setAliyun({ accessKeyId: '', accessKeySecret: '' })
  assert.equal(cleared.aliyun.configured, false)
  assert.equal(cleared.aliyun.source, 'manual')
  assert.equal(cleared.aliyun.claimed, false)
  host.stop()
})
