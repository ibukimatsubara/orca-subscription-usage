import { assert, test } from 'orca/testing'
import type { FetchLike, FetchResponse } from '../model'
import { fetchOpenKodoUsage } from './open-kodo'

const NOW = 1_790_000_000_000
const BASE = 'https://api.openkodo.ai/api/plugin/usage'

const fixture = {
  api_version: 1,
  plan: 'Go',
  plan_code: 'go',
  plan_used_pct: 21.12,
  window_5h_used_pct: 9.38,
  window_7d_used_pct: 38.52,
  resets_5h_at: '2026-12-19T10:27:38Z',
  resets_7d_at: '2026-12-21T13:27:38Z',
  period_end: '2026-10-22T14:13:20Z',
  credits_remaining_micros: 78871669,
  credits_included_micros: 100000000,
  model_window: { model: 'deepseek-v4.1-flash-1214', used: 1383, limit: 12077 }
}

function json(body: unknown, status = 200): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    }
  }
}

function routes(handler: (url: string) => FetchResponse) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: { ...(init?.headers ?? {}) } })
    return handler(url)
  }
  return { fetchImpl, calls }
}

test('maps plan and three windows to provider usage', async () => {
  const { fetchImpl, calls } = routes(() => json(fixture))

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.id, 'openkodo')
  assert.equal(usage.name, 'OpenKodo')
  assert.equal(usage.configured, true)
  assert.equal(usage.error, null)
  assert.equal(usage.plan, 'Go')
  assert.equal(usage.creditsRemainingUsd, null)
  assert.equal(usage.updatedAt, NOW)
  assert.deepEqual(usage.windows, [
    { id: '5h', label: '5-hour', usedPercent: 9.38, resetsAt: Date.parse('2026-12-19T10:27:38Z') },
    {
      id: 'weekly',
      label: 'Weekly',
      usedPercent: 38.52,
      resetsAt: Date.parse('2026-12-21T13:27:38Z')
    },
    { id: 'monthly', label: 'Month', usedPercent: 21.12, resetsAt: Date.parse('2026-10-22T14:13:20Z') }
  ])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, BASE)
  assert.equal(calls[0].headers.Authorization, 'Bearer ok_live_test_key')
})

test('hides the monthly reset when the plan period ends more than a month away', async () => {
  const body = {
    plan: 'Lite',
    plan_used_pct: 1,
    window_5h_used_pct: 14,
    window_7d_used_pct: 6,
    resets_5h_at: '2026-09-21T15:06:00Z',
    resets_7d_at: '2026-09-27T08:00:00Z',
    period_end: '2027-09-20T14:13:20Z'
  }
  const { fetchImpl } = routes(() => json(body))

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.deepEqual(usage.windows, [
    {
      id: '5h',
      label: '5-hour',
      usedPercent: 14,
      resetsAt: Date.parse('2026-09-21T15:06:00Z')
    },
    {
      id: 'weekly',
      label: 'Weekly',
      usedPercent: 6,
      resetsAt: Date.parse('2026-09-27T08:00:00Z')
    },
    { id: 'monthly', label: 'Month', usedPercent: 1, resetsAt: null }
  ])
})

test('skips missing percentages, clamps values and ignores an unreadable reset date', async () => {
  const body = {
    plan: 'Lite',
    window_5h_used_pct: 155.5,
    resets_5h_at: 'not-a-date',
    period_end: '2027-01-07T13:27:38Z'
  }
  const { fetchImpl } = routes(() => json(body))

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.plan, 'Lite')
  assert.deepEqual(usage.windows, [{ id: '5h', label: '5-hour', usedPercent: 100, resetsAt: null }])
})

test('returns an error without the key when OpenKodo rejects the API key', async () => {
  const { fetchImpl } = routes(() => json({ error: 'unauthorized' }, 401))

  const usage = await fetchOpenKodoUsage('ok_live_secret_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'OpenKodo rejected the API key (HTTP 401)')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
  assert.ok(!JSON.stringify(usage).includes('ok_live_secret_key'))
})

test('reports an HTTP failure', async () => {
  const { fetchImpl } = routes(() => json({ error: 'boom' }, 503))

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.error, 'OpenKodo request failed (HTTP 503)')
  assert.equal(usage.plan, null)
})

test('reports an unreadable response body', async () => {
  const invalid: FetchResponse = {
    ok: true,
    status: 200,
    async json() {
      throw new SyntaxError('Unexpected token <')
    }
  }
  const { fetchImpl } = routes(() => invalid)

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.error, 'OpenKodo returned an invalid response')
})

test('reports a network failure', async () => {
  const fetchImpl: FetchLike = async () => {
    throw new Error('boom')
  }

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'OpenKodo request failed: boom')
})

test('does not expose the API key in a network error message', async () => {
  const key = 'ok_live_FAKE\nLEAKME'
  const fetchImpl: FetchLike = async () => {
    throw new TypeError(`Headers.append: "Bearer ${key}" is an invalid header value.`)
  }
  const usage = await fetchOpenKodoUsage(key, fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.match(String(usage.error), /^OpenKodo request failed: /)
  assert.ok(!String(usage.error).includes('LEAKME'))
  assert.ok(!String(usage.error).includes('ok_live_FAKE'))
})

test('reports an explicit API failure response', async () => {
  const { fetchImpl } = routes(() => json({ success: false, error: 'example' }))

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'OpenKodo returned an error response')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
})

test('reports a response without usage data as invalid', async () => {
  const { fetchImpl } = routes(() => json({ plan: 'Go' }))

  const usage = await fetchOpenKodoUsage('ok_live_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'OpenKodo returned an invalid response')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
})
