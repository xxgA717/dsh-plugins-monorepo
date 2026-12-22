import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ANTDIGITAL_OPENAPI_GATEWAY,
  ANTDIGITAL_USAGE_METHOD,
  percentEncode,
  gatewayTime,
  antUsageWindow,
  signAntRequest,
  queryApiKeyUsage,
  discoverAntTokenIds,
  fetchAntUsage,
} from '../antmass-openapi.js'
import { createHost, normalizeConfig } from '../index.js'

const AK = 'synthetic-ant-ak'
const SK = 'synthetic-ant-sk-not-a-real-secret'
const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  async text() { return typeof body === 'string' ? body : JSON.stringify(body) },
})
const usageReply = (usages, total = usages.length) => reply(200, {
  response: { req_msg_id: 'synthetic-request', result_code: 'OK', result_msg: 'success', usages, total },
})

test('OpenAPI 编码、网关 UTC 时间与完整的 5 分钟用量窗口', () => {
  assert.equal(percentEncode("a b!*'()~"), 'a%20b%21%2A%27%28%29~')
  assert.equal(gatewayTime(Date.UTC(2026, 11, 22, 14, 5, 6)), '2026-12-22T14:05:06Z')
  const window = antUsageWindow(Date.UTC(2026, 11, 22, 14, 7, 30))
  assert.equal(window.endMs, Date.UTC(2026, 11, 22, 14, 5))
  assert.equal(window.startMs, Date.UTC(2026, 11, 21, 14, 5))
  assert.equal(window.periodStart, '2026-12-21T14:05:00+00:00')
  assert.equal(window.periodEnd, '2026-12-22T14:05:00+00:00')
  // 恰好落在边界时，不能把刚开始的那一秒当成完整区间。
  assert.equal(antUsageWindow(Date.UTC(2026, 11, 22, 14, 5)).endMs, Date.UTC(2026, 11, 22, 14, 0))
})

test('HmacSHA1 签名：query 与 body 同签、字段排序、包含 sign_type', () => {
  const params = { sign_type: 'HmacSHA1', z: 'last', a: 'x y', method: 'antdigital.example', skip: undefined }
  const canonical = 'a=x%20y&method=antdigital.example&sign_type=HmacSHA1&z=last'
  const expected = createHmac('sha1', SK).update(canonical).digest('base64')
  assert.equal(signAntRequest(params, SK), expected)
  assert.notEqual(signAntRequest({ ...params, sign_type: undefined }, SK), expected)
  assert.notEqual(signAntRequest(params, `${SK}-different`), expected)
})

test('queryApiKeyUsage：表单和 query 共用签名，解析金额外的整数用量字段', async () => {
  let captured
  const now = Date.UTC(2026, 11, 22, 14, 7, 30)
  const result = await queryApiKeyUsage({
    accessKeyId: AK,
    accessKeySecret: SK,
    tokenId: 'token-synthetic',
    startTime: '2026-12-21T14:05:00+00:00',
    endTime: '2026-12-22T14:05:00+00:00',
    now,
    requestId: 'fixed-request-id',
    fetchImpl: async (url, init) => {
      captured = { url: String(url), init }
      return usageReply([{
        model_id: 'synthetic/model', call_count: '7', total_tokens: '1234',
        input_tokens: 1000, output_tokens: '234', cache_tokens: '56',
      }])
    },
  })
  assert.ok(captured)
  assert.ok(captured.url.startsWith(`${ANTDIGITAL_OPENAPI_GATEWAY}?`))
  assert.equal(captured.init.method, 'POST')
  assert.equal(captured.init.headers['content-type'], 'application/x-www-form-urlencoded')
  const url = new URL(captured.url)
  const query = Object.fromEntries(url.searchParams)
  assert.equal(query.method, ANTDIGITAL_USAGE_METHOD)
  assert.equal(query.sign_type, 'HmacSHA1')
  assert.equal(query.access_key, AK)
  assert.equal(query.req_time, '2026-12-22T14:07:30Z')
  assert.equal(query.req_msg_id, 'fixed-request-id')
  assert.equal(query._prod_code, 'DTMAAS')
  const body = Object.fromEntries(new URLSearchParams(captured.init.body))
  assert.equal(body.product_instance_id, 'dtmaas-prod')
  assert.equal(body.token_id, 'token-synthetic')
  assert.equal(body.start_time, '2026-12-21T14:05:00+00:00')
  assert.equal(body.page_size, '10')
  const all = { ...query, ...body }
  const { sign, ...unsigned } = all
  assert.equal(sign, signAntRequest(unsigned, SK))
  assert.equal(captured.url.includes(SK), false)
  assert.equal(captured.init.body.includes(SK), false)
  assert.deepEqual(result.rows, [{
    modelId: 'synthetic/model', callCount: 7, totalTokens: 1234, inputTokens: 1000, outputTokens: 234, cacheTokens: 56,
  }])
  assert.equal(result.requestId, 'synthetic-request')
})

test('官方网关错误：签名/凭据、Key 不存在、超时、网络和坏 JSON', async () => {
  const base = { accessKeyId: AK, accessKeySecret: SK, tokenId: 'token-synthetic', startTime: 'a', endTime: 'b' }
  const rejectsWith = async (fetchImpl, code, pattern) => {
    await assert.rejects(() => queryApiKeyUsage({ ...base, fetchImpl }), (error) => {
      assert.equal(error.code, code)
      assert.match(error.message, pattern)
      return true
    })
  }
  await rejectsWith(async () => reply(200, { response: { result_code: 'INVALID_SIGNATURE', result_msg: 'Invalid Signature' } }), 'invalid-credentials', /AK\/SK 校验失败/)
  await rejectsWith(async () => reply(200, { response: { result_code: 'UNKNOWN_ERROR', result_msg: 'API Key does not exist' } }), 'token-not-found', /API Key 不存在或已删除/)
  await rejectsWith(async () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }) }, 'timeout', /超时/)
  await rejectsWith(async () => { throw new Error('socket closed') }, 'network', /socket closed/)
  await rejectsWith(async () => reply(502, '<html>bad gateway</html>'), 'format', /不是 JSON/)
  await assert.rejects(() => queryApiKeyUsage({ ...base, accessKeySecret: '', fetchImpl: async () => reply(500, {}) }), /缺少蚂蚁数科服务账号 AK\/SK/)
})

test('API Key ID 自动发现只读下拉选项，过滤已删除、重复和非法值', async () => {
  const urls = []
  const fetchImpl = async (url) => {
    urls.push(String(url))
    if (String(url).endsWith('/onexapi/common/spi/userInfo')) return reply(200, { success: true, data: { tenantId: 'tenant-1' } })
    if (String(url).endsWith('/api/v1/user-tokens/dropdown-options')) return reply(200, {
      success: true,
      data: [
        { uniqueId: 'token-main', tokenName: '主要调用' },
        { uniqueId: 'token-deleted', tokenName: '已删', deleted: true },
        { uniqueId: 'token-main', tokenName: '重复' },
        { uniqueId: 'token-zero', tokenName: '' },
        { uniqueId: 42, tokenName: 'bad' },
      ],
    })
    return reply(404, {})
  }
  const tokens = await discoverAntTokenIds({ cookie: 'sid=synthetic', fetchImpl })
  assert.deepEqual(tokens, [
    { id: 'token-main', name: '主要调用' },
    { id: 'token-zero', name: 'token-zero' },
  ])
  assert.equal(urls.some((url) => url.includes('authorization')), false)
  await assert.rejects(() => discoverAntTokenIds({
    cookie: 'sid=expired',
    fetchImpl: async () => reply(401, { success: false }),
  }), (error) => error.code === 'cookie-invalid' && /控制台登录已失效/.test(error.message))
})

test('fetchAntUsage：分页、聚合、部分失败与保存的 ID 独立于失效 Cookie', async () => {
  const requests = []
  const row = (index) => ({
    model_id: `model-${String(index)}`, call_count: 1, total_tokens: 10,
    input_tokens: 6, output_tokens: 2, cache_tokens: 2,
  })
  const now = Date.UTC(2026, 11, 22, 14, 7, 30)
  const fetchImpl = async (url, init) => {
    const body = Object.fromEntries(new URLSearchParams(init.body))
    requests.push({ url: String(url), body })
    if (String(url).endsWith('/onexapi/common/spi/userInfo')) return reply(401, { success: false })
    if (body.token_id === 'token-a') {
      if (body.page_num === '1') return usageReply(Array.from({ length: 10 }, (_, index) => row(index)), 12)
      return usageReply([row(10), row(11)], 12)
    }
    if (body.token_id === 'token-b') return usageReply([{ model_id: 'model-b', call_count: 3, total_tokens: 30, input_tokens: 16, output_tokens: 8, cache_tokens: 6 }])
    return reply(200, { response: { result_code: 'UNKNOWN_ERROR', result_msg: 'API Key does not exist' } })
  }
  const tokens = [
    { id: 'token-a', name: 'Key A' }, { id: 'token-b', name: 'Key B' }, { id: 'token-c', name: 'Key C' },
  ]
  // 即便 Cookie 已失效，显式保存的 token ID 仍走官方 AK/SK 接口；不把 Cookie 发到网关。
  const result = await fetchAntUsage({ accessKeyId: AK, accessKeySecret: SK, tokens, cookie: 'sid=expired', fetchImpl, now })
  assert.deepEqual(result.totals, { totalCalls: 15, totalTokens: 150, inputTokens: 88, outputTokens: 32, cacheTokens: 30 })
  assert.deepEqual(result.keys.map((key) => [key.id, key.totalCalls, key.totalTokens]), [['token-a', 12, 120], ['token-b', 3, 30]])
  assert.equal(result.keys[0].models.length, 12)
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0], /^Key C：API Key 不存在或已删除/)
  assert.deepEqual(result.tokens, tokens)
  assert.equal(requests.filter((item) => item.body.token_id === 'token-a').map((item) => item.body.page_num).join(','), '1,2')
  const gatewayRequests = requests.filter((item) => item.url.startsWith(ANTDIGITAL_OPENAPI_GATEWAY))
  assert.equal(gatewayRequests.length, 4)
  assert.equal(gatewayRequests.some((item) => /sid=expired/.test(item.url) || item.body.cookie), false)
  await assert.rejects(() => fetchAntUsage({ accessKeyId: AK, accessKeySecret: SK, fetchImpl }), (error) => error.code === 'missing-token')
})

test('createHost：保存/脱敏/清除 AK/SK 与 tokenIds，官方用量缓存独立于积分', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ant-openapi-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'state.json')
  let down = false
  let calls = 0
  const fetchImpl = async (url, init) => {
    const gateway = String(url).startsWith(ANTDIGITAL_OPENAPI_GATEWAY)
    if (gateway) calls += 1
    if (gateway && down) return reply(503, 'temporarily unavailable')
    if (!gateway) return reply(503, 'unrelated source unavailable')
    const body = Object.fromEntries(new URLSearchParams(init.body))
    if (body.token_id === 'token-a') return usageReply([{ model_id: 'm1', call_count: 2, total_tokens: 100, input_tokens: 70, output_tokens: 20, cache_tokens: 10 }])
    if (body.token_id === 'token-b') return usageReply([{ model_id: 'm2', call_count: 1, total_tokens: 30, input_tokens: 20, output_tokens: 5, cache_tokens: 5 }])
    return reply(200, { response: { result_code: 'UNKNOWN_ERROR', result_msg: 'API Key does not exist' } })
  }
  const host = createHost(normalizeConfig({ stateFile, autoRefresh: false, timeoutMs: 3000 }), { fetchImpl })
  t.after(() => host.stop())
  const saved = await host.setAntUsage({ accessKeyId: AK, accessKeySecret: SK, tokenIds: 'token-a, token-b' })
  assert.equal(saved.antUsage.configured, true)
  assert.equal(saved.antUsage.keySource, 'state')
  assert.equal(saved.antUsage.totals.totalTokens, 130)
  assert.equal(saved.antUsage.totals.totalCalls, 3)
  assert.deepEqual(saved.antUsage.keys.map((key) => [key.name, key.totalTokens]), [['token-a', 100], ['token-b', 30]])
  assert.equal(saved.antUsage.error, null)
  assert.equal(saved.antmass.configured, false)
  assert.equal(saved.antmass.credits, null)
  const serialized = JSON.stringify(saved)
  assert.equal(serialized.includes(SK), false)
  assert.equal(serialized.includes(AK), false)
  assert.equal(saved.antUsage.keyHint.includes(SK), false)
  const disk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(disk.antUsage.accessKeySecret, SK)
  assert.deepEqual(disk.antUsage.tokens.map((token) => token.id), ['token-a', 'token-b'])
  assert.equal(disk.antUsageCache.totals.totalTokens, 130)
  assert.equal(calls, 2)

  down = true
  const failed = await host.refresh({ force: true })
  assert.equal(failed.antUsage.totals.totalTokens, 130) // 同一凭据失败仍保留上次用量
  assert.match(failed.antUsage.error, /HTTP 503|不是 JSON/)
  await assert.rejects(() => host.setAntUsage({ tokenIds: 'token-x sk-not-an-id!' }), /API Key ID 格式不对/)
  assert.equal(host.snapshot().antUsage.totals.totalTokens, 130)

  const cleared = await host.setAntUsage({ accessKeyId: null, accessKeySecret: null, tokenIds: null })
  assert.equal(cleared.antUsage.configured, false)
  assert.equal(cleared.antUsage.totals, null)
  assert.equal(cleared.antUsage.error, null)
  const clearedDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(clearedDisk.antUsage.accessKeySecret, '')
  assert.deepEqual(clearedDisk.antUsage.tokens, [])
})
