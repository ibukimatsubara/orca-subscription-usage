# Subscription Usage for Orca

An [Orca](https://github.com/stablyai/orca) plugin that shows your **Command Code** and **OpenKodo**
subscription usage in Orca's status bar and a sidebar panel — providers Orca does not track on its
own.

Orca's built-in usage meters cover Claude, Codex, OpenCode Go, and others, but not Command Code or
OpenKodo. This plugin adds two compact items to the left side of the status bar (before Orca's own
usage meters) and a **Subscription Usage** panel in the right sidebar with progress bars, reset
times and remaining credits.

| Provider | What it shows | Where the data comes from |
| --- | --- | --- |
| Command Code | Plan, 5-hour and weekly rolling windows, remaining credits | The `cmd` CLI's billing routes (`/alpha/billing/credits`, `/alpha/billing/subscriptions`, `/alpha/whoami`) |
| OpenKodo | Plan, monthly, 5-hour and weekly windows | OpenKodo's documented plugin usage endpoint (`/api/plugin/usage`) |

| Light | Dark |
| --- | --- |
| ![Subscription Usage panel, light theme](docs/screenshots/panel-light.png) | ![Subscription Usage panel, dark theme](docs/screenshots/panel-dark.png) |

When one provider fails or has no credential, only that card changes:

| Failed | Not configured |
| --- | --- |
| ![Command Code error card](docs/screenshots/panel-error.png) | ![Sign-in instruction cards](docs/screenshots/panel-unconfigured.png) |

Screenshots are drawn by Orca from the `plugin check` scenarios in `src/panel.check.ts` (sample
data).

## Requirements

- Orca 1.4.300 or newer, with plugins enabled (Settings → Plugins).
- A Command Code or OpenKodo subscription whose login or API key is already stored on this machine
  (see [Credentials](#credentials)).

## Install

```sh
orca plugin install ibukimatsubara/orca-subscription-usage
```

On Linux, `orca` may be the GNOME screen reader. Use `orca-ide` (or the `orca` shim Orca installs
under `~/.config/orca/linux-orca-cli-shim/`) instead:

```sh
orca-ide plugin install ibukimatsubara/orca-subscription-usage
```

You can also add the folder under Settings → Plugins → **Development folders…**. This plugin runs a
worker process (`trusted-worker`), so Orca shows what it would get and asks for approval once
before it starts. It asks for no Orca capabilities (`settings`, `storage`, `secrets` are not used);
it only updates its own status-bar items and answers its own panel.

## Credentials

The plugin has no key fields of its own. It reads existing logins, in this order:

| Provider | First | Then |
| --- | --- | --- |
| Command Code | `~/.commandcode/auth.json` (`apiKey`, written by `cmd login`) | `~/.pi/agent/auth.json` → `command-code` (`type: "api_key"`) |
| OpenKodo | `~/.config/openkodo/config.json` (`api_key`, written by the OpenKodo CLI `ok`) | `~/.pi/agent/auth.json` → `openkodo` (`type: "api_key"`) |

On macOS the OpenKodo CLI stores its config at
`~/Library/Application Support/openkodo/config.json`; the plugin checks that path too.
Only literal `api_key` values are used from Pi's `auth.json`: entries whose `key` is a `!command`
or contains a `$VAR` / `${VAR}` reference are skipped, because this plugin does not run commands or
expand environment variables.

Environment variables (`COMMAND_CODE_API_KEY`, `OPENKODO_API_KEY`) are **not** read: Orca starts
plugin workers with a restricted environment that does not pass them through.

A provider without a credential is left out: its status-bar item stays hidden and its card in the
panel tells you to sign in. Nothing is sent to a provider until a credential is found.

## What you see

- **Status bar:** two left-aligned items (before Orca's own usage meters), each shaped like a usage
  meter: a provider icon and one percentage, the highest rounded usage across its windows (for
  example `39%`). When a plan has no rolling windows, the item shows the remaining credit amount
  instead (for example `$12.50`). The item turns yellow at 75% and red at 90%. Click an item to
  expand both items
  to every window's percentage (for example `5h 9% · 7d 39% · month 21%`); click again to collapse
  them. Hover for plan, reset times and remaining credits. If a provider fails, its item shows
  `error` in red and the tooltip explains why.
- **Panel:** **Subscription Usage** in the right sidebar shows one card per provider with a progress
  bar and reset time for each window, the plan, and remaining credits for Command Code. If the
  worker cannot answer, the panel shows the reason and a **Retry** button.
- **Refresh:** the worker polls every 60 seconds while the plugin is enabled and posts the new
  snapshot to open panels. A request that does not answer within 15 seconds is reported as that
  provider's error and does not hold up the other provider.

## Limitations

- Orca plugins cannot add entries to Orca's built-in Usage roster/popover yet (upstream
  [#48465](https://github.com/stablyai/orca/issues/48465)); a plugin API for that is open as
  [#49381](https://github.com/stablyai/orca/pull/49381). Until it ships, this plugin uses
  left-aligned status-bar items next to the usage meters and its own sidebar panel. Status-bar
  items draw text only — meter bars inside plugin status-bar items are also an open upstream PR
  ([#57641](https://github.com/stablyai/orca/pull/57641)).
- **Command Code's endpoints are alpha.** `https://api.commandcode.ai/alpha/...` is what the
  Command Code CLI itself uses; it is not a documented, versioned API and may change without
  notice. If a route changes, the tooltip and panel show the error and polling keeps trying.
- **OpenKodo's month reset is hidden on annual plans.** `GET /api/plugin/usage` reports only
  `period_end`, which on an annual plan is the end of the paid year rather than the next monthly
  reset. When `period_end` is more than a month away, the month window shows its percentage without
  a reset time.
- **Ollama Cloud is not supported yet.** Its session/weekly percentages are only available from the
  cookie-authenticated settings page (upstream Orca PRs
  [#37829](https://github.com/stablyai/orca/pull/37829) and
  [#11197](https://github.com/stablyai/orca/pull/11197) are open).
- The plugin only sends read-only `GET` requests, to the provider its credential belongs to. Keys
  are sent as `Authorization: Bearer` headers to those providers only.

## Development

No build step and no dependencies: Orca transpiles `src/*.ts(x)` when the plugin loads.

```sh
orca-ide plugin types .                 # write typings to .orca/types (gitignored)
orca-ide plugin validate . --json       # manifest and file checks
EMPTY="$(mktemp -d)"
env HOME="$EMPTY" USERPROFILE="$EMPTY" XDG_CONFIG_HOME="$EMPTY" \
  orca-ide plugin test . --json         # unit, worker and panel tests (hermetic)
env HOME="$EMPTY" USERPROFILE="$EMPTY" XDG_CONFIG_HOME="$EMPTY" \
  orca-ide plugin check . --json        # render every panel.check.ts scenario
```

`plugin check` and `plugin shot` start the real worker; the empty `HOME` above keeps them from
reading your real credentials and calling provider APIs. The tests replace `HOME` and `fetch`
themselves. On Windows, `os.homedir()` reads `USERPROFILE`; `plugin shot` also needs the running
Orca's runtime file in its config folder. Opening the panel after signing in reads the new
credential right away: `usage.get` starts a refresh when a provider had no credential.

Screenshots of the panel without touching real data, settings or your sidebar (Orca's window must
be hidden or minimized for `--scenario` shots):

```sh
EMPTY="$(mktemp -d)"
mkdir -p "$EMPTY/orca"
cp "${XDG_CONFIG_HOME:-$HOME/.config}/orca/orca-runtime.json" "$EMPTY/orca/"
env HOME="$EMPTY" USERPROFILE="$EMPTY" XDG_CONFIG_HOME="$EMPTY" \
  orca-ide plugin shot . --scenario configured --out .orca/shots/panel.png
rm -rf "$EMPTY"
```

Live loop: `orca-ide plugin dev load .` (approval is printed on first load; re-run with
`--approve <fingerprint>`), `orca-ide plugin logs local.subscription-usage`, and
`orca-ide plugin dev unload .`.

### Files

- `src/model.ts` — shared data shapes (`ProviderUsage`, `UsageSnapshot`, `FetchLike`).
- `src/protocol.ts` — the panel ↔ worker contract (`usage.get`, `usage.changed`).
- `src/providers/` — `command-code.ts` and `open-kodo.ts`: fetch, parse, map to `ProviderUsage`.
- `src/keys.ts` — credential file lookup order.
- `src/presentation.ts` — status-bar text, tone, tooltip and reset formatting.
- `src/worker.ts` — polling, status-bar updates, `usage.get` handler.
- `src/panel.tsx` — the **Subscription Usage** sidebar panel.
- `src/panel.check.ts` — `plugin check` scenarios (unconfigured, configured, annual, failed).

## License

MIT — see [LICENSE](LICENSE).
