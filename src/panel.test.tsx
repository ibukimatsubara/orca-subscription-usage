import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { UsageSnapshot } from './model'
import * as panel from './panel'

const NOW = 1_790_000_000_000
const RESET_5H = NOW + 2 * 3_600_000
const RESET_WEEK = NOW + 3 * 86_400_000
const RESET_MONTH = NOW + 19 * 86_400_000

const ready: UsageSnapshot = {
  updatedAt: NOW,
  providers: [
    {
      id: 'command-code',
      name: 'Command Code',
      configured: true,
      error: null,
      plan: 'GOAT',
      windows: [
        { id: '5h', label: '5-hour', usedPercent: 1, resetsAt: RESET_5H },
        { id: 'weekly', label: 'Weekly', usedPercent: 0, resetsAt: RESET_WEEK }
      ],
      creditsRemainingUsd: 51.785602799,
      updatedAt: NOW
    },
    {
      id: 'openkodo',
      name: 'OpenKodo',
      configured: true,
      error: null,
      plan: 'Go',
      windows: [
        { id: '5h', label: '5-hour', usedPercent: 9.38, resetsAt: RESET_5H },
        { id: 'weekly', label: 'Weekly', usedPercent: 38.52, resetsAt: RESET_WEEK },
        { id: 'monthly', label: 'Month', usedPercent: 21.12, resetsAt: RESET_MONTH }
      ],
      creditsRemainingUsd: null,
      updatedAt: NOW
    }
  ]
}

const unconfigured: UsageSnapshot = {
  updatedAt: NOW,
  providers: [
    {
      id: 'command-code',
      name: 'Command Code',
      configured: false,
      error: null,
      plan: null,
      windows: [],
      creditsRemainingUsd: null,
      updatedAt: null
    },
    {
      id: 'openkodo',
      name: 'OpenKodo',
      configured: false,
      error: null,
      plan: null,
      windows: [],
      creditsRemainingUsd: null,
      updatedAt: null
    }
  ]
}

let view: TestPanel | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

test('renders usage windows, plans and remaining credits', async () => {
  view = await mount(panel, { host: mockHost({ requests: { 'usage.get': () => ready } }) })
  await view.settled()

  assert.ok(view.find({ text: 'Subscription Usage' }))
  assert.ok(view.find({ label: 'Command Code' }))
  assert.ok(view.find({ label: 'OpenKodo' }))
  assert.ok(view.find({ text: 'GOAT' }))
  assert.ok(view.find({ text: 'Go' }))
  assert.equal(view.findAll({ text: '5-hour' }).length, 2)
  assert.ok(view.find({ text: 'Weekly' }))
  assert.ok(view.find({ text: 'Month' }))
  assert.ok(view.find({ text: '1% used' }))
  assert.ok(view.find({ text: '0% used' }))
  assert.ok(view.find({ text: '9% used' }))
  assert.ok(view.find({ text: '39% used' }))
  assert.ok(view.find({ text: '21% used' }))
  assert.ok(view.find({ text: '$51.79 credits left' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('updates when the worker posts a new snapshot', async () => {
  view = await mount(panel, { host: mockHost({ requests: { 'usage.get': () => ready } }) })
  await view.settled()

  const updated: UsageSnapshot = {
    updatedAt: NOW + 60_000,
    providers: [
      {
        ...ready.providers[0],
        windows: [{ id: '5h', label: '5-hour', usedPercent: 50, resetsAt: RESET_5H }]
      },
      ready.providers[1]
    ]
  }
  await view.post('usage.changed', updated)

  assert.ok(view.find({ text: '50% used' }))
  assert.equal(view.find({ text: '1% used' }), null)
  assert.deepEqual(view.errors, [])
})

test('explains how to sign in when nothing is configured', async () => {
  view = await mount(panel, {
    host: mockHost({ requests: { 'usage.get': () => unconfigured } })
  })
  await view.settled()

  assert.equal(view.findAll({ text: /No API key found/ }).length, 2)
  assert.equal(view.findAll({ text: /% used/ }).length, 0)
  assert.deepEqual(view.errors, [])
})

test('shows a provider error with its reason and keeps the other provider', async () => {
  const failed: UsageSnapshot = {
    updatedAt: NOW,
    providers: [
      {
        ...ready.providers[0],
        error: 'Command Code rejected the API key (HTTP 401)',
        windows: [],
        creditsRemainingUsd: null
      },
      ready.providers[1]
    ]
  }
  view = await mount(panel, { host: mockHost({ requests: { 'usage.get': () => failed } }) })
  await view.settled()

  assert.ok(view.find({ text: /rejected the API key \(HTTP 401\)/ }))
  assert.ok(view.find({ text: '9% used' }))
  assert.deepEqual(view.errors, [])
})

test('offers a retry when the worker cannot answer', async () => {
  let attempts = 0
  view = await mount(panel, {
    host: mockHost({
      requests: {
        'usage.get': () => {
          attempts += 1
          if (attempts === 1) throw hostError('unavailable')
          return ready
        }
      }
    })
  })
  await view.settled()

  assert.ok(view.find({ text: /Could not load usage: unavailable/ }))
  await view.press({ text: 'Retry' })
  assert.ok(view.find({ text: '9% used' }))
  assert.equal(attempts, 2)
  assert.deepEqual(view.errors, [])
})
