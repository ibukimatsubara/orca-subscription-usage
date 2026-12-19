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

function findWindow(
  usage: ProviderUsage,
  id: UsageWindow['id']
): UsageWindow | undefined {
  return usage.windows.find((window) => window.id === id)
}

function statusText(usage: ProviderUsage): string {
  const fiveHour = findWindow(usage, '5h')
  const weekly = findWindow(usage, 'weekly')

  const parts: string[] = []
  if (fiveHour !== undefined) parts.push(`5h ${formatPercent(fiveHour.usedPercent)}`)
  if (weekly !== undefined) parts.push(`7d ${formatPercent(weekly.usedPercent)}`)

  if (parts.length === 0) {
    const monthly = findWindow(usage, 'monthly')
    if (monthly !== undefined) {
      parts.push(`month ${formatPercent(monthly.usedPercent)}`)
    } else if (usage.creditsRemainingUsd !== null) {
      parts.push(`${formatUsd(usage.creditsRemainingUsd)} left`)
    }
  }

  const text = parts.length > 0 ? `${usage.name} ${parts.join(' · ')}` : usage.name
  return truncate(text, 64)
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

export function statusBarUpdateFor(usage: ProviderUsage, now: number): StatusBarUpdate {
  if (!usage.configured) {
    return { id: usage.id, visible: false }
  }

  if (usage.error !== null) {
    return {
      id: usage.id,
      visible: true,
      text: `${usage.name}: error`,
      tone: 'danger',
      tooltip: truncate(`${usage.name} usage error: ${usage.error}`, 256)
    }
  }

  return {
    id: usage.id,
    visible: true,
    text: statusText(usage),
    tone: statusTone(usage),
    tooltip: statusTooltip(usage, now)
  }
}
