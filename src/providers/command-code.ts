import type { FetchLike, FetchResponse, ProviderUsage, UsageWindow } from '../model'

const BASE = 'https://api.commandcode.ai'
const PROVIDER_ID = 'command-code' as const
const PROVIDER_NAME = 'Command Code'

type JsonBody = Record<string, unknown>

type JsonResult =
  | { ok: true; body: JsonBody }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function redactKey(message: string, apiKey: string): string {
  if (apiKey.length === 0) return message
  return message.split(apiKey).join('[redacted]')
}

async function getJson(
  url: string,
  apiKey: string,
  fetchImpl: FetchLike
): Promise<JsonResult> {
  let response: FetchResponse
  try {
    response = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json'
      }
    })
  } catch (error) {
    const message = redactKey(errorMessage(error), apiKey)
    return {
      ok: false,
      error: `${PROVIDER_NAME} request failed: ${message}`
    }
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        error: `${PROVIDER_NAME} rejected the API key (HTTP ${response.status})`
      }
    }
    return {
      ok: false,
      error: `${PROVIDER_NAME} request failed (HTTP ${response.status})`
    }
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    return { ok: false, error: `${PROVIDER_NAME} returned an invalid response` }
  }
  if (!isRecord(body)) {
    return { ok: false, error: `${PROVIDER_NAME} returned an invalid response` }
  }
  if (body.success === false) {
    return { ok: false, error: `${PROVIDER_NAME} returned an error response` }
  }
  return { ok: true, body }
}

function failure(error: string, now: () => number): ProviderUsage {
  return {
    id: PROVIDER_ID,
    name: PROVIDER_NAME,
    configured: true,
    error,
    plan: null,
    windows: [],
    creditsRemainingUsd: null,
    updatedAt: now()
  }
}

function creditsRemaining(body: JsonBody): number | null {
  const credits = body.credits
  if (!isRecord(credits)) return null

  let total = 0
  let found = false
  for (const key of ['monthlyCredits', 'purchasedCredits', 'freeCredits']) {
    const value = credits[key]
    if (isFiniteNumber(value)) {
      total += value
      found = true
    }
  }
  return found ? total : null
}

function usageWindows(body: JsonBody): UsageWindow[] {
  const limits = body.windowLimits
  if (!isRecord(limits) || limits.limited === false) return []

  const definitions = [
    { key: 'fiveHour', id: '5h', label: '5-hour' },
    { key: 'weekly', id: 'weekly', label: 'Weekly' }
  ] as const

  const windows: UsageWindow[] = []
  for (const definition of definitions) {
    const raw = limits[definition.key]
    if (!isRecord(raw)) continue
    if (!isFiniteNumber(raw.used) || !isFiniteNumber(raw.cap) || raw.cap <= 0) {
      continue
    }
    const resetAt = raw.resetAt
    windows.push({
      id: definition.id,
      label: definition.label,
      usedPercent: Math.round(clamp((raw.used / raw.cap) * 100, 0, 100)),
      resetsAt: isFiniteNumber(resetAt) && resetAt > 0 ? resetAt : null
    })
  }
  return windows
}

function planName(body: JsonBody): string | null {
  const data = body.data
  if (!isRecord(data)) return null
  const planId = data.planId
  if (typeof planId !== 'string' || planId.length === 0) return null
  if (planId.startsWith('individual-')) {
    const plan = planId.slice('individual-'.length)
    return plan.length > 0 ? plan.toUpperCase() : null
  }
  return planId
}

export async function fetchCommandCodeUsage(
  apiKey: string,
  fetchImpl: FetchLike,
  now: () => number = () => Date.now()
): Promise<ProviderUsage> {
  const whoami = await getJson(
    `${BASE}/alpha/whoami?limits=1`,
    apiKey,
    fetchImpl
  )
  if (!whoami.ok) return failure(whoami.error, now)

  const org = whoami.body.org
  const orgId =
    isRecord(org) && typeof org.id === 'string' && org.id.length > 0
      ? org.id
      : null
  const query = orgId === null ? '' : `?orgId=${encodeURIComponent(orgId)}`

  const [creditsResult, subscriptionsResult] = await Promise.all([
    getJson(`${BASE}/alpha/billing/credits${query}`, apiKey, fetchImpl),
    getJson(`${BASE}/alpha/billing/subscriptions${query}`, apiKey, fetchImpl)
  ])
  if (!creditsResult.ok) return failure(creditsResult.error, now)
  if (!subscriptionsResult.ok) return failure(subscriptionsResult.error, now)

  const plan = planName(subscriptionsResult.body)
  const windows = usageWindows(creditsResult.body)
  const credits = creditsRemaining(creditsResult.body)
  if (plan === null && windows.length === 0 && credits === null) {
    return failure(`${PROVIDER_NAME} returned an invalid response`, now)
  }

  return {
    id: PROVIDER_ID,
    name: PROVIDER_NAME,
    configured: true,
    error: null,
    plan,
    windows,
    creditsRemainingUsd: credits,
    updatedAt: now()
  }
}
