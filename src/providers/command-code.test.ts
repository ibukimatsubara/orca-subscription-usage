import { assert, test } from 'orca/testing'
import type { FetchLike, FetchResponse } from '../model'
import { fetchCommandCodeUsage } from './command-code'

const NOW = 1_790_000_000_000
const BASE = 'https://api.commandcode.ai'

const whoamiPersonal = {
  success: true,
  user: { id: 'u1', name: 'Test User', email: 'tester@example.com', userName: 'tester' },
  org: null
}

const creditsPersonal = {
  credits: {
    belowThreshold: false,
    creditThreshold: 5,
    monthlyCredits: 51.785602799,
    purchasedCredits: 0,
    freeCredits: 0
  },
  windowLimits: {
    limited: true,
    exceeded: null,
    fiveHour: { used: 0.0721122024, cap: 14, exceeded: false, resetAt: 1797678478872 },
    weekly: { used: 0.0964915854, cap: 35, exceeded: false, resetAt: 1798132302891 }
  }
}

const subscriptions = {
  success: true,
  data: {
    id: 'sub_test',
    status: 'active',
    planId: 'individual-goat',
    currentPeriodStart: '2026-12-03T01:52:09.000Z',
    currentPeriodEnd: '2027-01-03T01:52:09.000Z',
    cancelAtPeriodEnd: false
  }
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

function routes(handlers: Record<string, (url: string) => FetchResponse>) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: { ...(init?.headers ?? {}) } })
    const prefix = Object.keys(handlers).find((key) => url.startsWith(key))
    return prefix === undefined ? json({ message: 'not found' }, 404) : handlers[prefix](url)
  }
  return { fetchImpl, calls }
}

test('maps credits, rolling windows and plan to provider usage', async () => {
  const { fetchImpl, calls } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () => json(creditsPersonal),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.id, 'command-code')
  assert.equal(usage.name, 'Command Code')
  assert.equal(usage.configured, true)
  assert.equal(usage.error, null)
  assert.equal(usage.plan, 'GOAT')
  assert.equal(usage.updatedAt, NOW)
  assert.equal(usage.creditsRemainingUsd, 51.785602799)
  assert.deepEqual(usage.windows, [
    { id: '5h', label: '5-hour', usedPercent: 1, resetsAt: 1797678478872 },
    { id: 'weekly', label: 'Weekly', usedPercent: 0, resetsAt: 1798132302891 }
  ])
  assert.equal(calls[0].url, `${BASE}/alpha/whoami?limits=1`)
  assert.deepEqual(
    new Set(calls.map((call) => call.url)),
    new Set([
      `${BASE}/alpha/whoami?limits=1`,
      `${BASE}/alpha/billing/credits`,
      `${BASE}/alpha/billing/subscriptions`
    ])
  )
  assert.ok(calls.every((call) => call.headers.Authorization === 'Bearer user_test_key'))
})

test('adds orgId to billing requests for an organization account', async () => {
  const whoamiOrg = {
    success: true,
    user: whoamiPersonal.user,
    org: { id: 'org_123', login: 'acme' }
  }
  const { fetchImpl, calls } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiOrg),
    [`${BASE}/alpha/billing/credits`]: () => json(creditsPersonal),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_org_key', fetchImpl, () => NOW)

  assert.equal(usage.error, null)
  assert.equal(calls[0].url, `${BASE}/alpha/whoami?limits=1`)
  assert.ok(calls.some((call) => call.url === `${BASE}/alpha/billing/credits?orgId=org_123`))
  assert.ok(calls.some((call) => call.url === `${BASE}/alpha/billing/subscriptions?orgId=org_123`))
})

test('omits windows when the plan has no rolling limits', async () => {
  const credits = {
    credits: { monthlyCredits: 12, purchasedCredits: 0, freeCredits: 0 },
    windowLimits: { limited: false, exceeded: null, fiveHour: null, weekly: null }
  }
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () => json(credits),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.error, null)
  assert.deepEqual(usage.windows, [])
  assert.equal(usage.creditsRemainingUsd, 12)
})

test('clamps used percent and skips windows without a positive cap', async () => {
  const credits = {
    credits: { monthlyCredits: 1, purchasedCredits: 2, freeCredits: 3 },
    windowLimits: {
      limited: true,
      fiveHour: { used: 40, cap: 30, resetAt: 0 },
      weekly: { used: 2, cap: 0, resetAt: 1798132302891 }
    }
  }
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () => json(credits),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.deepEqual(usage.windows, [{ id: '5h', label: '5-hour', usedPercent: 100, resetsAt: null }])
  assert.equal(usage.creditsRemainingUsd, 6)
})

test('returns an error without the key when Command Code rejects the API key', async () => {
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () => json({ message: 'unauthorized' }, 401),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_secret_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'Command Code rejected the API key (HTTP 401)')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
  assert.equal(usage.updatedAt, NOW)
  assert.ok(!JSON.stringify(usage).includes('user_secret_key'))
})

test('reports an HTTP failure from the first request', async () => {
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json({ message: 'boom' }, 500)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'Command Code request failed (HTTP 500)')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
  assert.equal(usage.updatedAt, NOW)
})

test('reports an unreadable response body', async () => {
  const invalid: FetchResponse = {
    ok: true,
    status: 200,
    async json() {
      throw new SyntaxError('Unexpected token <')
    }
  }
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () => invalid,
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.error, 'Command Code returned an invalid response')
})

test('reports a network failure', async () => {
  const fetchImpl: FetchLike = async () => {
    throw new Error('boom')
  }

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'Command Code request failed: boom')
})

test('does not expose the API key in a network error message', async () => {
  const key = 'FAKE_TEST_VALUE\nLEAKME'
  const fetchImpl: FetchLike = async () => {
    throw new TypeError(`Headers.append: "Bearer ${key}" is an invalid header value.`)
  }
  const usage = await fetchCommandCodeUsage(key, fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.match(String(usage.error), /^Command Code request failed: /)
  assert.ok(!String(usage.error).includes('LEAKME'))
  assert.ok(!String(usage.error).includes('FAKE_TEST_VALUE'))
})

test('reports an explicit API failure response', async () => {
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () => json({ success: false, error: 'example' }),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'Command Code returned an error response')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
  assert.equal(usage.creditsRemainingUsd, null)
})

test('reports a response that contains no usage data', async () => {
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () =>
      json({ credits: {}, windowLimits: { limited: false } }),
    [`${BASE}/alpha/billing/subscriptions`]: () => json({ success: true, data: {} })
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'Command Code returned an invalid response')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
  assert.equal(usage.creditsRemainingUsd, null)
})

test('reports a plan without usage data as invalid', async () => {
  const { fetchImpl } = routes({
    [`${BASE}/alpha/whoami`]: () => json(whoamiPersonal),
    [`${BASE}/alpha/billing/credits`]: () =>
      json({ credits: {}, windowLimits: { limited: true, fiveHour: null, weekly: null } }),
    [`${BASE}/alpha/billing/subscriptions`]: () => json(subscriptions)
  })

  const usage = await fetchCommandCodeUsage('user_test_key', fetchImpl, () => NOW)

  assert.equal(usage.configured, true)
  assert.equal(usage.error, 'Command Code returned an invalid response')
  assert.equal(usage.plan, null)
  assert.deepEqual(usage.windows, [])
  assert.equal(usage.creditsRemainingUsd, null)
})
