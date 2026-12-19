import type { UsageSnapshot } from './model'

declare module 'orca' {
  interface PluginRequests {
    'usage.get': { output: UsageSnapshot }
  }

  interface PluginPanelEvents {
    'usage.changed': UsageSnapshot
  }
}
