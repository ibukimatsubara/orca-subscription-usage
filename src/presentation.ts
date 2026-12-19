import type { ProviderUsage, UsageWindow } from './model'

export type StatusBarUpdate = {
  id: string
  visible: boolean
  text?: string
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  tooltip?: string
}

const SHORT_LABELS: Record<UsageWindow['id'], string> = {
  '5h': '5h',
  weekly: '7d',
  monthly: 'month'
}

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

export function formatPercent(value: number): string {
  return `${Math.round(clamp(value, 0, 100))}%`
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`
}

export function formatResetsAt(now: number, resetsAt: number): string {
  const remaining = resetsAt - now
  if (remaining <= 0) return 'resets soon'
  if (remaining < MINUTE) return 'resets in <1m'
  if (remaining < HOUR) return `resets in ${Math.floor(remaining / MINUTE)}m`
  if (remaining < DAY) {
    const hours = Math.floor(remaining / HOUR)
    const minutes = Math.floor((remaining % HOUR) / MINUTE)
    return minutes > 0 ? `resets in ${hours}h ${minutes}m` : `resets in ${hours}h`
  }
  const days = Math.floor(remaining / DAY)
  const hours = Math.floor((remaining % DAY) / HOUR)
  return hours > 0 ? `resets in ${days}d ${hours}h` : `resets in ${days}d`
}

function statusText(usage: ProviderUsage, expanded: boolean): string {
  if (expanded) {
    if (usage.windows.length > 0) {
      return truncate(
        usage.windows
          .map((window) => `${SHORT_LABELS[window.id]} ${formatPercent(window.usedPercent)}`)
          .join(' · '),
        64
      )
    }

    if (usage.creditsRemainingUsd !== null) {
      return truncate(`${formatUsd(usage.creditsRemainingUsd)} left`, 64)
    }

    return truncate(usage.name, 64)
  }

  if (usage.windows.length > 0) {
    let highest = -Infinity
    for (const window of usage.windows) {
      highest = Math.max(highest, window.usedPercent)
    }
    return formatPercent(highest)
  }

  if (usage.creditsRemainingUsd !== null) {
    return formatUsd(usage.creditsRemainingUsd)
  }

  return truncate(usage.name, 64)
}

function statusTone(usage: ProviderUsage): NonNullable<StatusBarUpdate['tone']> {
  let highest = -Infinity
  for (const window of usage.windows) {
    highest = Math.max(highest, Math.round(clamp(window.usedPercent, 0, 100)))
  }
  if (highest >= 90) return 'danger'
  if (highest >= 75) return 'warning'
  return 'neutral'
}

function statusTooltip(usage: ProviderUsage, now: number): string {
  const head =
    usage.plan !== null && usage.plan.length > 0
      ? `${usage.name} · ${usage.plan}`
      : usage.name

  const details: string[] = []
  for (const window of usage.windows) {
    let detail = `${SHORT_LABELS[window.id]} ${formatPercent(window.usedPercent)}`
    if (window.resetsAt !== null) {
      detail += ` (${formatResetsAt(now, window.resetsAt)})`
    }
    details.push(detail)
  }
  if (usage.creditsRemainingUsd !== null) {
    details.push(`${formatUsd(usage.creditsRemainingUsd)} credits left`)
  }

  const tooltip =
    details.length > 0 ? `${head} — ${details.join('; ')}` : head
  return truncate(tooltip, 256)
}

export function statusBarUpdateFor(
  usage: ProviderUsage,
  now: number,
  expanded = false
): StatusBarUpdate {
  if (!usage.configured) {
    return { id: usage.id, visible: false }
  }

  if (usage.error !== null) {
    return {
      id: usage.id,
      visible: true,
      text: 'error',
      tone: 'danger',
      tooltip: truncate(`${usage.name} usage error: ${usage.error}`, 256)
    }
  }

  return {
    id: usage.id,
    visible: true,
    text: statusText(usage, expanded),
    tone: statusTone(usage),
    tooltip: statusTooltip(usage, now)
  }
}
