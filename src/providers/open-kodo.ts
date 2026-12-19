import type { FetchLike, FetchResponse, ProviderUsage, UsageWindow } from '../model'

const URL = 'https://api.openkodo.ai/api/plugin/usage'
const PROVIDER_ID = 'openkodo' as const
const PROVIDER_NAME = 'OpenKodo'

type JsonBody = Record<string, unknown>

type JsonResult =
  | { ok: true; body: JsonBody }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

function addWindow(
  windows: UsageWindow[],
  usedValue: unknown,
  resetValue: unknown,
  id: UsageWindow['id'],
  label: string
): void {
  if (typeof usedValue !== 'number' || !Number.isFinite(usedValue)) return
  windows.push({
    id,
    label,
    usedPercent: clamp(usedValue, 0, 100),
    resetsAt: parseTimestamp(resetValue)
  })
}

export async function fetchOpenKodoUsage(
  apiKey: string,
  fetchImpl: FetchLike,
  now: () => number = () => Date.now()
): Promise<ProviderUsage> {
  const result = await getJson(URL, apiKey, fetchImpl)
  if (!result.ok) return failure(result.error, now)

  const body = result.body
  const windows: UsageWindow[] = []
  addWindow(windows, body.window_5h_used_pct, body.resets_5h_at, '5h', '5-hour')
  addWindow(windows, body.window_7d_used_pct, body.resets_7d_at, 'weekly', 'Weekly')
  addWindow(windows, body.plan_used_pct, body.period_end, 'monthly', 'Month')
  if (windows.length === 0) {
    return failure(`${PROVIDER_NAME} returned an invalid response`, now)
  }

  return {
    id: PROVIDER_ID,
    name: PROVIDER_NAME,
    configured: true,
    error: null,
    plan: typeof body.plan === 'string' ? body.plan : null,
    windows,
    creditsRemainingUsd: null,
    updatedAt: now()
  }
}
