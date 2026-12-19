import { assert, test } from 'orca/testing'
import type { ProviderUsage, UsageWindow } from './model'
import { formatPercent, formatResetsAt, formatUsd, statusBarUpdateFor } from './presentation'

const NOW = Date.parse('2026-12-19T08:00:00Z')
const HOUR = 3_600_000
const DAY = 86_400_000

function makeWindow(
  id: UsageWindow['id'],
  usedPercent: number,
  resetsAt: number | null = null
): UsageWindow {
  const labels = { '5h': '5-hour', weekly: 'Weekly', monthly: 'Month' } as const
  return { id, label: labels[id], usedPercent, resetsAt }
}

function provider(over: Partial<ProviderUsage> = {}): ProviderUsage {
  return {
    id: 'openkodo',
    name: 'OpenKodo',
    configured: true,
    error: null,
    plan: 'Go',
    windows: [],
    creditsRemainingUsd: null,
    updatedAt: NOW,
    ...over
  }
}

test('hides the item while no credential is configured', () => {
  assert.deepEqual(statusBarUpdateFor(provider({ configured: false }), NOW), {
    id: 'openkodo',
    visible: false
  })
})

test('shows 5h and 7d usage with plan, resets and the month window in the tooltip', () => {
  const update = statusBarUpdateFor(
    provider({
      windows: [
        makeWindow('5h', 9.38, NOW + 2 * HOUR + 15 * 60_000),
        makeWindow('weekly', 38.52, NOW + 3 * DAY + 4 * HOUR),
        makeWindow('monthly', 21.12, NOW + 19 * DAY)
      ]
    }),
    NOW
  )

  assert.deepEqual(update, {
    id: 'openkodo',
    visible: true,
    text: '39%',
    tone: 'neutral',
    tooltip:
      'OpenKodo · Go — 5h 9% (resets in 2h 15m); 7d 39% (resets in 3d 4h); month 21% (resets in 19d)'
  })
})

test('shows credits left in the tooltip for Command Code', () => {
  const update = statusBarUpdateFor(
    provider({
      id: 'command-code',
      name: 'Command Code',
      plan: 'GOAT',
      creditsRemainingUsd: 51.785602799,
      windows: [
        makeWindow('5h', 1, NOW + 2 * HOUR),
        makeWindow('weekly', 0, NOW + 3 * DAY + 4 * HOUR)
      ]
    }),
    NOW
  )

  assert.deepEqual(update, {
    id: 'command-code',
    visible: true,
    text: '1%',
    tone: 'neutral',
    tooltip:
      'Command Code · GOAT — 5h 1% (resets in 2h); 7d 0% (resets in 3d 4h); $51.79 credits left'
  })
})

test('picks the tone from the highest rounded window percentage', () => {
  const tone = (usedPercent: number) =>
    statusBarUpdateFor(provider({ windows: [makeWindow('5h', usedPercent)] }), NOW).tone

  assert.equal(tone(74), 'neutral')
  assert.equal(tone(74.6), 'warning')
  assert.equal(tone(75), 'warning')
  assert.equal(tone(89), 'warning')
  assert.equal(tone(90), 'danger')
  assert.equal(tone(100), 'danger')
})

test('shows the highest used percent, or credits or the name when there are no windows', () => {
  assert.equal(
    statusBarUpdateFor(provider({ windows: [makeWindow('monthly', 21.12)] }), NOW).text,
    '21%'
  )
  assert.equal(
    statusBarUpdateFor(
      provider({
        id: 'command-code',
        name: 'Command Code',
        plan: null,
        creditsRemainingUsd: 12.5
      }),
      NOW
    ).text,
    '$12.50'
  )
  const bare = statusBarUpdateFor(provider({ plan: null }), NOW)
  assert.equal(bare.text, 'OpenKodo')
  assert.equal(bare.tooltip, 'OpenKodo')
  assert.equal(
    statusBarUpdateFor(provider({ windows: [makeWindow('5h', 5)] }), NOW).text,
    '5%'
  )
})

test('shows a compact error item with its reason', () => {
  const update = statusBarUpdateFor(
    provider({ error: 'OpenKodo rejected the API key (HTTP 401)', plan: null }),
    NOW
  )

  assert.deepEqual(update, {
    id: 'openkodo',
    visible: true,
    text: 'error',
    tone: 'danger',
    tooltip: 'OpenKodo usage error: OpenKodo rejected the API key (HTTP 401)'
  })
})

test('expands to every window when expanded', () => {
  const update = statusBarUpdateFor(
    provider({
      windows: [
        makeWindow('5h', 9.38, NOW + 2 * HOUR),
        makeWindow('weekly', 38.52, NOW + 3 * DAY + 4 * HOUR),
        makeWindow('monthly', 21.12, NOW + 19 * DAY)
      ]
    }),
    NOW,
    true
  )

  assert.equal(update.visible, true)
  assert.equal(update.text, '5h 9% · 7d 39% · month 21%')
  assert.equal(update.tone, 'neutral')
  assert.match(String(update.tooltip), /^OpenKodo · Go — 5h 9% /)
  assert.equal(
    statusBarUpdateFor(provider({ creditsRemainingUsd: 12.5 }), NOW, true).text,
    '$12.50 left'
  )
})

test('keeps text and tooltip within the status bar limits', () => {
  const update = statusBarUpdateFor(provider({ error: 'x'.repeat(400) }), NOW)
  assert.equal(update.tooltip?.length, 256)
  assert.ok((update.text?.length ?? 0) <= 64)
})

test('formats percentages, dollar amounts and reset times', () => {
  assert.equal(formatPercent(9.38), '9%')
  assert.equal(formatPercent(38.52), '39%')
  assert.equal(formatPercent(0.515), '1%')
  assert.equal(formatPercent(150), '100%')
  assert.equal(formatPercent(-3), '0%')

  assert.equal(formatUsd(51.785602799), '$51.79')
  assert.equal(formatUsd(0), '$0.00')
  assert.equal(formatUsd(12), '$12.00')

  assert.equal(formatResetsAt(NOW, NOW + 30_000), 'resets in <1m')
  assert.equal(formatResetsAt(NOW, NOW + 45 * 60_000), 'resets in 45m')
  assert.equal(formatResetsAt(NOW, NOW + 2 * HOUR), 'resets in 2h')
  assert.equal(formatResetsAt(NOW, NOW + 2 * HOUR + 15 * 60_000), 'resets in 2h 15m')
  assert.equal(formatResetsAt(NOW, NOW + 3 * DAY), 'resets in 3d')
  assert.equal(formatResetsAt(NOW, NOW + 3 * DAY + 4 * HOUR), 'resets in 3d 4h')
  assert.equal(formatResetsAt(NOW, NOW - 5 * 60_000), 'resets soon')
})
