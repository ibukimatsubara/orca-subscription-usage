import { assert, test } from 'orca/testing'
import { resolveApiKeys } from './keys'
import type { KeySources } from './keys'

const HOME = '/home/tester'

function sources(files: Record<string, string>, overrides: Partial<KeySources> = {}): KeySources {
  return {
    homeDir: HOME,
    platform: 'linux',
    xdgConfigHome: undefined,
    readFile: async (path) => files[path] ?? null,
    ...overrides
  }
}

const piAuth = {
  'command-code': { type: 'api_key', key: 'cc-pi-key' },
  openkodo: { type: 'api_key', key: 'ok-pi-key' }
}

test('reads the Command Code CLI login', async () => {
  const keys = await resolveApiKeys(
    sources({
      [`${HOME}/.commandcode/auth.json`]: JSON.stringify({ apiKey: '  cc-cli-key  ' })
    })
  )
  assert.deepEqual(keys, { commandCode: 'cc-cli-key', openKodo: null })
})

test('reads the OpenKodo CLI login under ~/.config', async () => {
  const keys = await resolveApiKeys(
    sources({
      [`${HOME}/.config/openkodo/config.json`]: JSON.stringify({
        base_url: 'https://api.openkodo.ai',
        api_key: 'ok-cli-key',
        email: 'tester@example.com'
      })
    })
  )
  assert.deepEqual(keys, { commandCode: null, openKodo: 'ok-cli-key' })
})

test('reads the OpenKodo CLI login under XDG_CONFIG_HOME', async () => {
  const keys = await resolveApiKeys(
    sources(
      { '/xdg/openkodo/config.json': JSON.stringify({ api_key: 'ok-xdg-key' }) },
      { xdgConfigHome: '/xdg' }
    )
  )
  assert.deepEqual(keys, { commandCode: null, openKodo: 'ok-xdg-key' })
})

test('uses the macOS Application Support folder for the OpenKodo CLI login', async () => {
  const path = `${HOME}/Library/Application Support/openkodo/config.json`
  const keys = await resolveApiKeys(
    sources({ [path]: JSON.stringify({ api_key: 'ok-mac-key' }) }, { platform: 'darwin' })
  )
  assert.deepEqual(keys, { commandCode: null, openKodo: 'ok-mac-key' })
})

test('falls back to Pi credentials for both providers', async () => {
  const keys = await resolveApiKeys(
    sources({ [`${HOME}/.pi/agent/auth.json`]: JSON.stringify(piAuth) })
  )
  assert.deepEqual(keys, { commandCode: 'cc-pi-key', openKodo: 'ok-pi-key' })
})

test('prefers the provider CLI login over the Pi credential', async () => {
  const keys = await resolveApiKeys(
    sources({
      [`${HOME}/.commandcode/auth.json`]: JSON.stringify({ apiKey: 'cc-cli-key' }),
      [`${HOME}/.config/openkodo/config.json`]: JSON.stringify({ api_key: 'ok-cli-key' }),
      [`${HOME}/.pi/agent/auth.json`]: JSON.stringify(piAuth)
    })
  )
  assert.deepEqual(keys, { commandCode: 'cc-cli-key', openKodo: 'ok-cli-key' })
})

test('ignores malformed files, non-api_key entries and empty keys', async () => {
  const keys = await resolveApiKeys(
    sources({
      [`${HOME}/.commandcode/auth.json`]: 'not json',
      [`${HOME}/.config/openkodo/config.json`]: JSON.stringify({ api_key: '   ' }),
      [`${HOME}/.pi/agent/auth.json`]: JSON.stringify({
        'command-code': { type: 'oauth', key: 'oauth-key' },
        openkodo: { type: 'api_key' }
      })
    })
  )
  assert.deepEqual(keys, { commandCode: null, openKodo: null })
})

test('returns null keys when no credential file exists', async () => {
  const keys = await resolveApiKeys(sources({}))
  assert.deepEqual(keys, { commandCode: null, openKodo: null })
})
