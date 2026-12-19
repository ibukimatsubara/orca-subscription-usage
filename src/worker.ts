import { readFile as fsReadFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import { resolveApiKeys } from './keys'
import type { FetchLike, ProviderId, ProviderUsage, UsageSnapshot } from './model'
import { statusBarUpdateFor } from './presentation'
import { fetchCommandCodeUsage } from './providers/command-code'
import { fetchOpenKodoUsage } from './providers/open-kodo'

const POLL_MS = 60_000
const REQUEST_TIMEOUT_MS = 15_000

let api: OrcaWorkerApi | null = null
let snapshot: UsageSnapshot | null = null
let refreshing = false
let pendingRefresh = false
let timer: ReturnType<typeof setTimeout> | null = null
let expanded = false

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readFileOrNull(path: string): Promise<string | null> {
  try {
    return await fsReadFile(path, 'utf8')
  } catch {
    return null
  }
}

function unconfigured(id: ProviderId, name: string): ProviderUsage {
  return {
    id,
    name,
    configured: false,
    error: null,
    plan: null,
    windows: [],
    creditsRemainingUsd: null,
    updatedAt: null
  }
}

function timedOut(id: ProviderId, name: string): ProviderUsage {
  return {
    id,
    name,
    configured: true,
    error: `${name} request failed: request timed out`,
    plan: null,
    windows: [],
    creditsRemainingUsd: null,
    updatedAt: Date.now()
  }
}

function withTimeout<T>(request: Promise<T>, onTimeout: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timeoutId = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(onTimeout())
    }, REQUEST_TIMEOUT_MS)
    request.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutId)
        resolve(value)
      },
      (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutId)
        reject(error)
      }
    )
  })
}

async function refresh(): Promise<void> {
  if (refreshing) return
  const orca = api
  if (orca === null) return
  refreshing = true
  try {
    const keys = await resolveApiKeys({
      homeDir: homedir(),
      platform: process.platform,
      xdgConfigHome: process.env.XDG_CONFIG_HOME,
      readFile: readFileOrNull
    })

    const fetchImpl = globalThis.fetch as unknown as FetchLike
    const withSignal = (controller: AbortController): FetchLike => (
      url,
      init
    ) => fetchImpl(url, { ...init, signal: controller.signal })
    const commandCodeController = new AbortController()
    const openKodoController = new AbortController()
    const [commandCode, openKodo] = await Promise.all([
      keys.commandCode === null
        ? Promise.resolve(unconfigured('command-code', 'Command Code'))
        : withTimeout(
            fetchCommandCodeUsage(
              keys.commandCode,
              withSignal(commandCodeController),
              () => Date.now()
            ),
            () => {
              commandCodeController.abort()
              return timedOut('command-code', 'Command Code')
            }
          ),
      keys.openKodo === null
        ? Promise.resolve(unconfigured('openkodo', 'OpenKodo'))
        : withTimeout(
            fetchOpenKodoUsage(
              keys.openKodo,
              withSignal(openKodoController),
              () => Date.now()
            ),
            () => {
              openKodoController.abort()
              return timedOut('openkodo', 'OpenKodo')
            }
          )
    ])

    snapshot = { providers: [commandCode, openKodo], updatedAt: Date.now() }
    orca.panels.post('usage.changed', snapshot)
    for (const provider of snapshot.providers) {
      await orca.host.call(
        'statusBar.update',
        statusBarUpdateFor(provider, Date.now(), expanded)
      )
    }
  } catch (error) {
    orca.log(`subscription-usage refresh failed: ${errorMessage(error)}`)
  } finally {
    refreshing = false
    if (pendingRefresh) {
      pendingRefresh = false
      void refresh()
    }
  }
}

function commandSummary(): string {
  if (snapshot === null) return 'Subscription usage is still loading.'
  const now = Date.now()
  return snapshot.providers
    .map((provider) => {
      const tooltip = statusBarUpdateFor(provider, now).tooltip
      return typeof tooltip === 'string'
        ? tooltip
        : `${provider.name}: no API key found`
    })
    .join('\n')
}

function tick(): void {
  void refresh()
  timer = setTimeout(tick, POLL_MS)
}

export default function activate(orca: OrcaWorkerApi): void {
  api = orca
  snapshot = null
  expanded = false
  refreshing = false
  pendingRefresh = false
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }

  orca.commands.register('subscription-usage.show', async () => {
    const current = snapshot
    if (
      current !== null &&
      current.providers.some((provider) => provider.configured)
    ) {
      expanded = !expanded
      const now = Date.now()
      for (const provider of current.providers) {
        if (!provider.configured) continue
        await orca.host.call(
          'statusBar.update',
          statusBarUpdateFor(provider, now, expanded)
        )
      }
    }
    return commandSummary()
  })

  orca.panels.handle('usage.get', async () => {
    if (snapshot === null) {
      if (!refreshing) void refresh()
    } else if (snapshot.providers.some((provider) => !provider.configured)) {
      if (refreshing) pendingRefresh = true
      else void refresh()
    }
    return snapshot ?? { providers: [], updatedAt: null }
  })
  void refresh()
  timer = setTimeout(tick, POLL_MS)
}

export function deactivate(): void {
  pendingRefresh = false
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}
