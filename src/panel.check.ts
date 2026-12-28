import { defineCheck } from 'orca/testing'
import type { UsageSnapshot } from './model'

const updatedAt = Date.now()
const reset5h = updatedAt + 2 * 3_600_000
const resetWeek = updatedAt + 3 * 86_400_000
const resetMonth = updatedAt + 19 * 86_400_000

function configured(): UsageSnapshot {
  return {
    updatedAt,
    providers: [
      {
        id: 'command-code',
        name: 'Command Code',
        configured: true,
        error: null,
        plan: 'GOAT',
        windows: [
          { id: '5h', label: '5-hour', usedPercent: 12, resetsAt: reset5h },
          { id: 'weekly', label: 'Weekly', usedPercent: 34, resetsAt: resetWeek }
        ],
        creditsRemainingUsd: 42.5,
        updatedAt
      },
      {
        id: 'openkodo',
        name: 'OpenKodo',
        configured: true,
        error: null,
        plan: 'Go',
        windows: [
          { id: '5h', label: '5-hour', usedPercent: 9.38, resetsAt: reset5h },
          { id: 'weekly', label: 'Weekly', usedPercent: 38.52, resetsAt: resetWeek },
          { id: 'monthly', label: 'Month', usedPercent: 21.12, resetsAt: resetMonth }
        ],
        creditsRemainingUsd: null,
        updatedAt
      }
    ]
  }
}

function annual(): UsageSnapshot {
  const base = configured()
  return {
    updatedAt,
    providers: [
      base.providers[0],
      {
        ...base.providers[1],
        plan: 'Lite',
        windows: [
          { id: '5h', label: '5-hour', usedPercent: 14, resetsAt: updatedAt + 53 * 60_000 },
          { id: 'weekly', label: 'Weekly', usedPercent: 6, resetsAt: updatedAt + 6 * 86_400_000 },
          { id: 'monthly', label: 'Month', usedPercent: 1, resetsAt: null }
        ]
      }
    ]
  }
}

function unconfigured(): UsageSnapshot {
  return {
    updatedAt,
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
}

function failed(): UsageSnapshot {
  const base = configured()
  return {
    updatedAt,
    providers: [
      {
        ...base.providers[0],
        error: 'Command Code rejected the API key (HTTP 401)',
        windows: [],
        creditsRemainingUsd: null
      },
      base.providers[1]
    ]
  }
}

export default defineCheck({
  unconfigured: { requests: { 'usage.get': unconfigured() } },
  configured: { requests: { 'usage.get': configured() } },
  annual: { requests: { 'usage.get': annual() } },
  failed: { requests: { 'usage.get': failed() } }
})
