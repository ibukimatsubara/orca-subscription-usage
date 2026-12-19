import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import type { FetchResponse } from './model'
import * as main from './worker'

const realFetch = globalThis.fetch
const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout

type StatusUpdate = { id: string; visible?: boolean; text?: string; tone?: string; tooltip?: string }

function json(body: unknown, status = 200): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    }
  }
}

function fixtures(now = Date.now()) {
  return {
    whoami: {
      success: true,
      user: { id: 'u1', name: 'Test User', email: 'tester@example.com', userName: 'tester' },
      org: null
    },
    credits: {
      credits: { monthlyCredits: 51.785602799, purchasedCredits: 0, freeCredits: 0 },
      windowLimits: {
        limited: true,
        fiveHour: { used: 0.0721122024, cap: 14, resetAt: now + 2 * 3_600_000 },
        weekly: { used: 0.0964915854, cap: 35, resetAt: now + 3 * 86_400_000 + 4 * 3_600_000 }
      }
    },
    subscriptions: {
      success: true,
      data: {
        planId: 'individual-goat',
        status: 'active',
        currentPeriodEnd: new Date(now + 20 * 86_400_000).toISOString()
      }
    },
    openkodo: {
      plan: 'Go',
      plan_used_pct: 21.12,
      window_5h_used_pct: 9.38,
      window_7d_used_pct: 38.52,
      resets_5h_at: new Date(now + 2 * 3_600_000).toISOString(),
      resets_7d_at: new Date(now + 3 * 86_400_000 + 4 * 3_600_000).toISOString(),
      period_end: new Date(now + 19 * 86_400_000).toISOString()
    }
  }
}

function routeFixture(url: string, f: ReturnType<typeof fixtures>): FetchResponse | null {
  if (url.startsWith('https://api.commandcode.ai/alpha/whoami')) return json(f.whoami)
  if (url.startsWith('https://api.commandcode.ai/alpha/billing/credits')) return json(f.credits)
  if (url.startsWith('https://api.commandcode.ai/alpha/billing/subscriptions')) return json(f.subscriptions)
  if (url.startsWith('https://api.openkodo.ai/api/plugin/usage')) return json(f.openkodo)
  return null
}

function installFetch(handler: (url: string) => FetchResponse | Promise<FetchResponse> | null) {
  const fetched: string[] = []
  ;(globalThis as unknown as { fetch: unknown }).fetch = async (input: unknown) => {
    const url = String(input)
    fetched.push(url)
    const response = await handler(url)
    return response ?? json({ message: 'not found' }, 404)
  }
  return fetched
}

function statusUpdates(host: ReturnType<typeof mockHost>): StatusUpdate[] {
  return host.callsOf('statusBar.update') as StatusUpdate[]
}

let tempHome = ''
const workers: { deactivate(): Promise<void> }[] = []
const savedEnv = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME
}

beforeEach(async () => {
  tempHome = await mkdtemp(join(tmpdir(), 'subscription-usage-test-'))
  process.env.HOME = tempHome
  process.env.USERPROFILE = tempHome
  delete process.env.XDG_CONFIG_HOME
})

afterEach(async () => {
  ;(globalThis as unknown as { fetch: unknown }).fetch = realFetch
  ;(globalThis as unknown as { setTimeout: unknown }).setTimeout = realSetTimeout
  ;(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = realClearTimeout
  for (const worker of workers.splice(0)) {
    await worker.deactivate().catch(() => undefined)
  }
  if (savedEnv.HOME === undefined) delete process.env.HOME
  else process.env.HOME = savedEnv.HOME
  if (savedEnv.USERPROFILE === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = savedEnv.USERPROFILE
  if (savedEnv.XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = savedEnv.XDG_CONFIG_HOME
  await rm(tempHome, { recursive: true, force: true })
})

function openKodoConfigPath(): string {
  if (process.platform === 'darwin') {
    return join(tempHome, 'Library', 'Application Support', 'openkodo', 'config.json')
  }
  if (process.platform === 'win32') {
    return join(tempHome, 'AppData', 'Roaming', 'openkodo', 'config.json')
  }
  return join(tempHome, '.config', 'openkodo', 'config.json')
}

async function writeCredentials(commandCode?: string, openKodo?: string): Promise<void> {
  if (commandCode !== undefined) {
    await mkdir(join(tempHome, '.commandcode'), { recursive: true })
    await writeFile(
      join(tempHome, '.commandcode', 'auth.json'),
      JSON.stringify({ apiKey: commandCode })
    )
  }
  if (openKodo !== undefined) {
    const configPath = openKodoConfigPath()
    await mkdir(dirname(configPath), { recursive: true })
    await writeFile(configPath, JSON.stringify({ api_key: openKodo }))
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let index = 0; index < 500; index += 1) {
    if (predicate()) return
    await new Promise<void>((resolve) => {
      realSetTimeout(resolve, 10)
    })
  }
  throw new Error('timed out waiting for the worker')
}

test('polls both providers on activation and updates the status bar and panel', async () => {
  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  const fetched = installFetch((url) => routeFixture(url, f))
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(() => statusUpdates(host).length >= 2)

  const commandCode = statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)
  const openKodo = statusUpdates(host).filter((update) => update.id === 'openkodo').at(-1)
  assert.equal(commandCode?.visible, true)
  assert.equal(commandCode?.text, '1%')
  assert.equal(commandCode?.tone, 'neutral')
  assert.match(
    String(commandCode?.tooltip),
    /^Command Code · GOAT — 5h 1% \(resets in [^)]+\); 7d 0% \(resets in [^)]+\); \$51\.79 credits left$/
  )
  assert.equal(openKodo?.visible, true)
  assert.equal(openKodo?.text, '39%')
  assert.match(
    String(openKodo?.tooltip),
    /^OpenKodo · Go — 5h 9% \(resets in [^)]+\); 7d 39% \(resets in [^)]+\); month 21% \(resets in [^)]+\)$/
  )
  const summary = await worker.command('subscription-usage.show')
  assert.match(
    String(summary),
    /^Command Code · GOAT — 5h 1% \(resets in [^)]+\); 7d 0% \(resets in [^)]+\); \$51\.79 credits left\nOpenKodo · Go — 5h 9% \(resets in [^)]+\); 7d 39% \(resets in [^)]+\); month 21% \(resets in [^)]+\)$/
  )
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)?.text,
    '5h 1% · 7d 0%'
  )
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'openkodo').at(-1)?.text,
    '5h 9% · 7d 39% · month 21%'
  )
  await worker.command('subscription-usage.show')
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)?.text,
    '1%'
  )
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'openkodo').at(-1)?.text,
    '39%'
  )

  const snapshot = await worker.request('usage.get')
  assert.equal(snapshot.providers.length, 2)
  assert.equal(snapshot.providers[0].id, 'command-code')
  assert.equal(snapshot.providers[0].configured, true)
  assert.equal(snapshot.providers[0].plan, 'GOAT')
  assert.equal(snapshot.providers[0].creditsRemainingUsd, 51.785602799)
  assert.equal(snapshot.providers[0].windows[0].usedPercent, 1)
  assert.equal(snapshot.providers[1].id, 'openkodo')
  assert.equal(snapshot.providers[1].windows[0].usedPercent, 9.38)
  assert.equal(snapshot.providers[1].windows[1].usedPercent, 38.52)
  assert.equal(snapshot.providers[1].windows[2].usedPercent, 21.12)
  assert.equal(typeof snapshot.updatedAt, 'number')
  assert.ok(worker.posts.some((post) => post.event === 'usage.changed'))
  assert.equal(fetched.length, 4)
  assert.deepEqual(worker.refusals, [])
})

test('keeps items hidden without credentials, then shows them after a login appears', async () => {
  const scheduled: { current: { fn: () => unknown; ms: number } | null } = { current: null }
  let cleared = 0
  ;(globalThis as unknown as { setTimeout: unknown }).setTimeout = (
    fn: (...args: unknown[]) => unknown,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 60_000) {
      scheduled.current = { fn: () => fn(...args), ms }
      return 111 as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn as never, ms, ...(args as never[]))
  }
  ;(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = (id: unknown) => {
    if (id === 111) {
      cleared += 1
      return
    }
    realClearTimeout(id as never)
  }

  const fetchedBefore = installFetch(() => null)
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(() => statusUpdates(host).length >= 2)
  const initial = statusUpdates(host)
  assert.deepEqual(initial.find((update) => update.id === 'command-code'), {
    id: 'command-code',
    visible: false
  })
  assert.deepEqual(initial.find((update) => update.id === 'openkodo'), {
    id: 'openkodo',
    visible: false
  })
  assert.equal(fetchedBefore.length, 0)
  const beforeSummary = statusUpdates(host).length
  assert.equal(
    await worker.command('subscription-usage.show'),
    'Command Code: no API key found\nOpenKodo: no API key found'
  )
  assert.equal(statusUpdates(host).length, beforeSummary)
  await waitFor(() => scheduled.current !== null)
  assert.equal(scheduled.current?.ms, 60_000)

  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  const fetchedAfter = installFetch((url) => routeFixture(url, f))

  scheduled.current!.fn()
  await waitFor(() => statusUpdates(host).length >= 4)
  const commandCode = statusUpdates(host)
    .filter((update) => update.id === 'command-code')
    .at(-1)
  assert.equal(commandCode?.visible, true)
  assert.equal(commandCode?.text, '1%')
  assert.equal(fetchedAfter.length, 4)

  await worker.command('subscription-usage.show')
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)?.text,
    '5h 1% · 7d 0%'
  )
  const beforeTick = statusUpdates(host).length
  scheduled.current!.fn()
  await waitFor(() => statusUpdates(host).length >= beforeTick + 2)
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)?.text,
    '5h 1% · 7d 0%'
  )
  assert.equal(
    statusUpdates(host).filter((update) => update.id === 'openkodo').at(-1)?.text,
    '5h 9% · 7d 39% · month 21%'
  )

  await worker.deactivate()
  assert.ok(cleared >= 1)
})

test('reports one provider failure without hiding the other provider', async () => {
  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  const fetched = installFetch((url) => {
    if (url.startsWith('https://api.commandcode.ai/alpha/billing/credits')) {
      return json({ message: 'unauthorized' }, 401)
    }
    return routeFixture(url, f)
  })
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(
    () => statusUpdates(host).filter((update) => update.id === 'openkodo' && update.visible === true).length >= 1
  )
  const commandCode = statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)
  assert.deepEqual(commandCode, {
    id: 'command-code',
    visible: true,
    text: 'error',
    tone: 'danger',
    tooltip: 'Command Code usage error: Command Code rejected the API key (HTTP 401)'
  })
  const openKodo = statusUpdates(host).filter((update) => update.id === 'openkodo').at(-1)
  assert.equal(openKodo?.visible, true)
  assert.equal(openKodo?.text, '39%')
  const summary = await worker.command('subscription-usage.show')
  assert.match(
    String(summary),
    /^Command Code usage error: Command Code rejected the API key \(HTTP 401\)\nOpenKodo · Go — /
  )

  const snapshot = await worker.request('usage.get')
  assert.equal(snapshot.providers[0].error, 'Command Code rejected the API key (HTTP 401)')
  assert.equal(snapshot.providers[1].error, null)
  assert.ok(fetched.length >= 4)
})

test('does not wait for the network on activation and answers an empty snapshot until the first refresh', async () => {
  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const fetched: string[] = []
  ;(globalThis as unknown as { fetch: unknown }).fetch = async (input: unknown) => {
    const url = String(input)
    fetched.push(url)
    await gate
    return routeFixture(url, f) ?? json({ message: 'not found' }, 404)
  }
  const host = mockHost()
  const started = mountWorker(main, { host })
  const worker = await Promise.race([
    started,
    new Promise<never>((_, reject) => {
      realSetTimeout(() => reject(new Error('activation waited for the network')), 500)
    })
  ])
  workers.push(worker)

  const early = await Promise.race([
    worker.request('usage.get'),
    new Promise<never>((_, reject) => {
      realSetTimeout(() => reject(new Error('usage.get waited for the network')), 500)
    })
  ])
  assert.deepEqual(early, { providers: [], updatedAt: null })
  assert.equal(statusUpdates(host).length, 0)
  assert.equal(
    await worker.command('subscription-usage.show'),
    'Subscription usage is still loading.'
  )

  release()
  await waitFor(() => statusUpdates(host).length >= 2)
  const late = await worker.request('usage.get')
  assert.equal(late.providers.length, 2)
  assert.equal(typeof late.updatedAt, 'number')
  assert.equal(fetched.length, 4)
})

test('refreshes when a panel asks after a login appears', async () => {
  const fetchedBefore = installFetch(() => null)
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(() => statusUpdates(host).length >= 2)
  assert.equal(fetchedBefore.length, 0)

  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  const fetchedAfter = installFetch((url) => routeFixture(url, f))
  await worker.request('usage.get')
  await waitFor(
    () => statusUpdates(host).filter((update) => update.visible === true).length >= 2
  )
  assert.equal(fetchedAfter.length, 4)
  const after = await worker.request('usage.get')
  assert.equal(after.providers.length, 2)
  assert.equal(after.providers.every((provider) => provider.configured === true), true)
})

test('reports a provider that does not answer within the request timeout', async () => {
  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  let nextTimer = 5000
  const pending = new Map<number, () => void>()
  ;(globalThis as unknown as { setTimeout: unknown }).setTimeout = (
    fn: (...args: unknown[]) => unknown,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 15_000) {
      const id = nextTimer++
      pending.set(id, () => fn(...args))
      return id as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn as never, ms, ...(args as never[]))
  }
  ;(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = (id: unknown) => {
    if (typeof id === 'number' && pending.delete(id)) return
    realClearTimeout(id as never)
  }
  const fetched = installFetch((url) => {
    if (url === 'https://api.commandcode.ai/alpha/whoami?limits=1') {
      return new Promise<FetchResponse>(() => undefined)
    }
    return routeFixture(url, f)
  })
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(() => fetched.includes('https://api.openkodo.ai/api/plugin/usage'))
  await new Promise<void>((resolve) => {
    realSetTimeout(resolve, 0)
  })
  await waitFor(() => pending.size >= 1)
  for (const fire of [...pending.values()]) fire()

  await waitFor(
    () => statusUpdates(host).filter((update) => update.visible === true).length >= 2
  )
  const commandCode = statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)
  assert.equal(commandCode?.visible, true)
  assert.equal(commandCode?.text, 'error')
  assert.equal(commandCode?.tone, 'danger')
  assert.equal(
    commandCode?.tooltip,
    'Command Code usage error: Command Code request failed: request timed out'
  )
  const openKodo = statusUpdates(host).filter((update) => update.id === 'openkodo').at(-1)
  assert.equal(openKodo?.visible, true)
  assert.equal(openKodo?.text, '39%')
  const snapshot = await worker.request('usage.get')
  assert.equal(snapshot.providers[0].error, 'Command Code request failed: request timed out')
  assert.equal(snapshot.providers[1].error, null)
  assert.equal(fetched.filter((url) => url.includes('/alpha/whoami')).length, 1)
})

test('runs a queued refresh when a panel asks during an in-flight refresh', async () => {
  await writeCredentials('cc_test_key', undefined)
  const f = fixtures()
  let gate = false
  let release: () => void = () => undefined
  const fetched: string[] = []
  ;(globalThis as unknown as { fetch: unknown }).fetch = async (input: unknown) => {
    const url = String(input)
    fetched.push(url)
    if (gate && url === 'https://api.commandcode.ai/alpha/whoami?limits=1') {
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
    return routeFixture(url, f) ?? json({ message: 'not found' }, 404)
  }
  const scheduled: { current: { fn: () => unknown } | null } = { current: null }
  ;(globalThis as unknown as { setTimeout: unknown }).setTimeout = (
    fn: (...args: unknown[]) => unknown,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 60_000) {
      scheduled.current = { fn: () => fn(...args) }
      return 111 as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn as never, ms, ...(args as never[]))
  }
  ;(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = (id: unknown) => {
    if (id === 111) return
    realClearTimeout(id as never)
  }
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(() =>
    statusUpdates(host).some((update) => update.id === 'command-code' && update.visible === true)
  )
  assert.ok(statusUpdates(host).some((update) => update.id === 'openkodo' && update.visible === false))
  await waitFor(() => scheduled.current !== null)

  gate = true
  const fetchedBefore = fetched.length
  scheduled.current!.fn()
  await waitFor(
    () =>
      fetched.length > fetchedBefore &&
      fetched.at(-1) === 'https://api.commandcode.ai/alpha/whoami?limits=1'
  )

  await writeCredentials(undefined, 'ok_test_key')
  await worker.request('usage.get')
  gate = false
  release()

  await waitFor(() =>
    statusUpdates(host).some((update) => update.id === 'openkodo' && update.visible === true)
  )
  const snapshot = await worker.request('usage.get')
  assert.equal(snapshot.providers[0].configured, true)
  assert.equal(snapshot.providers[1].configured, true)
  assert.equal(snapshot.providers[1].error, null)
  assert.equal(
    fetched.filter((url) => url === 'https://api.openkodo.ai/api/plugin/usage').length,
    1
  )
})

test('aborts the request when its timeout fires', async () => {
  await writeCredentials('cc_test_key', 'ok_test_key')
  const f = fixtures()
  let nextTimer = 6000
  const pending = new Map<number, () => void>()
  ;(globalThis as unknown as { setTimeout: unknown }).setTimeout = (
    fn: (...args: unknown[]) => unknown,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 15_000) {
      const id = nextTimer++
      pending.set(id, () => fn(...args))
      return id as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn as never, ms, ...(args as never[]))
  }
  ;(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = (id: unknown) => {
    if (typeof id === 'number' && pending.delete(id)) return
    realClearTimeout(id as never)
  }
  let whoamiSignal: AbortSignal | undefined
  const fetched: string[] = []
  ;(globalThis as unknown as { fetch: unknown }).fetch = async (
    input: unknown,
    init?: { signal?: AbortSignal }
  ) => {
    const url = String(input)
    fetched.push(url)
    if (url === 'https://api.commandcode.ai/alpha/whoami?limits=1') {
      whoamiSignal = init?.signal
      return new Promise<FetchResponse>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    return routeFixture(url, f) ?? json({ message: 'not found' }, 404)
  }
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  workers.push(worker)

  await waitFor(() => pending.size >= 1)
  for (const fire of [...pending.values()]) fire()
  await new Promise<void>((resolve) => {
    realSetTimeout(resolve, 0)
  })
  assert.equal(whoamiSignal?.aborted, true)
  await waitFor(
    () => statusUpdates(host).filter((update) => update.visible === true).length >= 2
  )
  const commandCode = statusUpdates(host).filter((update) => update.id === 'command-code').at(-1)
  assert.equal(commandCode?.text, 'error')
  assert.equal(fetched.filter((url) => url.includes('/alpha/whoami')).length, 1)
  assert.ok(!fetched.some((url) => url.includes('/alpha/billing/')))
  const snapshot = await worker.request('usage.get')
  assert.equal(snapshot.providers[0].error, 'Command Code request failed: request timed out')
  assert.equal(snapshot.providers[1].error, null)
})
