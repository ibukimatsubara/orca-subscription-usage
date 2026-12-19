import { join } from 'node:path'

export type KeySources = {
  homeDir: string
  platform?: string
  xdgConfigHome?: string | null
  readFile: (path: string) => Promise<string | null>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJson(
  readFile: KeySources['readFile'],
  path: string
): Promise<unknown> {
  let text: string | null
  try {
    text = await readFile(path)
  } catch {
    return null
  }
  if (typeof text !== 'string') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function commandCodeFileKey(json: unknown): string | null {
  if (!isRecord(json)) return null
  return nonEmptyString(json.apiKey)
}

function openKodoFileKey(json: unknown): string | null {
  if (!isRecord(json)) return null
  return nonEmptyString(json.api_key)
}

function piEntryKey(auth: unknown, provider: string): string | null {
  if (!isRecord(auth)) return null
  const entry = auth[provider]
  if (!isRecord(entry)) return null
  if (entry.type !== 'api_key') return null
  const key = nonEmptyString(entry.key)
  if (key === null) return null
  if (key.startsWith('!') || key.includes('$')) return null
  return key
}

export async function resolveApiKeys(
  sources: KeySources
): Promise<{ commandCode: string | null; openKodo: string | null }> {
  const { homeDir, platform, xdgConfigHome, readFile } = sources

  let openKodoConfigPath: string
  if (platform === 'darwin') {
    openKodoConfigPath = join(
      homeDir,
      'Library',
      'Application Support',
      'openkodo',
      'config.json'
    )
  } else if (platform === 'win32') {
    openKodoConfigPath = join(
      homeDir,
      'AppData',
      'Roaming',
      'openkodo',
      'config.json'
    )
  } else {
    openKodoConfigPath = join(
      xdgConfigHome || join(homeDir, '.config'),
      'openkodo',
      'config.json'
    )
  }

  const [commandCodeJson, openKodoJson] = await Promise.all([
    readJson(readFile, join(homeDir, '.commandcode', 'auth.json')),
    readJson(readFile, openKodoConfigPath)
  ])

  let commandCode = commandCodeFileKey(commandCodeJson)
  let openKodo = openKodoFileKey(openKodoJson)
  if (commandCode === null || openKodo === null) {
    const piAuthJson = await readJson(
      readFile,
      join(homeDir, '.pi', 'agent', 'auth.json')
    )
    if (commandCode === null) {
      commandCode = piEntryKey(piAuthJson, 'command-code')
    }
    if (openKodo === null) {
      openKodo = piEntryKey(piAuthJson, 'openkodo')
    }
  }

  return { commandCode, openKodo }
}
