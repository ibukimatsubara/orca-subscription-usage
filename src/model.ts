export type FetchResponse = {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<FetchResponse>

export type ProviderId = 'command-code' | 'openkodo'

export type WindowId = '5h' | 'weekly' | 'monthly'

export type UsageWindow = {
  id: WindowId
  label: string
  usedPercent: number
  resetsAt: number | null
}

export type ProviderUsage = {
  id: ProviderId
  name: string
  configured: boolean
  error: string | null
  plan: string | null
  windows: UsageWindow[]
  creditsRemainingUsd: number | null
  updatedAt: number | null
}

export type UsageSnapshot = {
  providers: ProviderUsage[]
  updatedAt: number | null
}
