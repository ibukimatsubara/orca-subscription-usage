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

let api: OrcaWorkerApi | null = null
let snapshot: UsageSnapshot | null = null
let refreshing = false
let timer: ReturnType<typeof setTimeout> | null = null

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
    const [commandCode, openKodo] = await Promise.all([
      keys.commandCode === null
        ? Promise.resolve(unconfigured('command-code', 'Command Code'))
        : fetchCommandCodeUsage(keys.commandCode, fetchImpl, () => Date.now()),
      keys.openKodo === null
        ? Promise.resolve(unconfigured('openkodo', 'OpenKodo'))
        : fetchOpenKodoUsage(keys.openKodo, fetchImpl, () => Date.now())
    ])

    snapshot = { providers: [commandCode, openKodo], updatedAt: Date.now() }
    orca.panels.post('usage.changed', snapshot)
    for (const provider of snapshot.providers) {
      await orca.host.call(
        'statusBar.update',
        statusBarUpdateFor(provider, Date.now())
      )
    }
  } catch (error) {
    orca.log(`subscription-usage refresh failed: ${errorMessage(error)}`)
  } finally {
    refreshing = false
  }
}

function tick(): void {
  void refresh()
  timer = setTimeout(tick, POLL_MS)
}

export default function activate(orca: OrcaWorkerApi): void {
  api = orca
  snapshot = null
  refreshing = false
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }

  orca.panels.handle(
    'usage.get',
    async () => snapshot ?? { providers: [], updatedAt: null }
  )
  void refresh()
  timer = setTimeout(tick, POLL_MS)
}

export function deactivate(): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}
