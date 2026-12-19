import {
  Badge,
  Button,
  Callout,
  Card,
  Heading,
  Progress,
  RelativeTime,
  Row,
  Stack,
  Text,
  atom,
  plugin,
  read,
  set,
  type PanelContext
} from 'orca'
import type { ProviderUsage, UsageSnapshot } from './model'
import { formatPercent, formatUsd } from './presentation'
import './protocol'

const snapshot = atom<UsageSnapshot | null>(null)
const loadError = atom<string | null>(null)

function errorCode(error: unknown): string | null {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code
    return typeof code === 'string' ? code : null
  }
  return null
}

async function load(): Promise<void> {
  set(loadError, null)
  try {
    const usage = await plugin.request('usage.get')
    set(snapshot, usage)
  } catch (error) {
    const code = errorCode(error)
    set(loadError, code !== null ? `Could not load usage: ${code}` : 'Could not load usage')
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('usage.changed', (payload) => {
      set(snapshot, payload)
      set(loadError, null)
    })
  )
  void load()
}

function ProviderCard({ usage }: { usage: ProviderUsage }) {
  return (
    <Card title={usage.name}>
      <Stack gap="sm">
        {!usage.configured ? (
          <Text muted>
            No API key found. Sign in with its CLI or Pi, then reopen this panel.
          </Text>
        ) : usage.error !== null ? (
          <Callout tone="danger" title="Couldn't read usage">
            <Text>{usage.error}</Text>
          </Callout>
        ) : (
          <>
            {usage.plan !== null && usage.plan.length > 0 ? (
              <Badge tone="accent">{usage.plan}</Badge>
            ) : null}
            {usage.windows.map((window) => (
              <Stack key={window.id} gap="xs">
                <Row justify="between">
                  <Text weight="medium">{window.label}</Text>
                  <Text>{formatPercent(window.usedPercent)} used</Text>
                </Row>
                <Progress label={window.label} labelHidden value={window.usedPercent} />
                {window.resetsAt !== null ? (
                  <Text muted size="xs">
                    Resets <RelativeTime at={window.resetsAt} format="short" />
                  </Text>
                ) : null}
              </Stack>
            ))}
            {usage.creditsRemainingUsd !== null ? (
              <Text size="sm">{formatUsd(usage.creditsRemainingUsd)} credits left</Text>
            ) : null}
          </>
        )}
      </Stack>
    </Card>
  )
}

export default function SubscriptionUsagePanel() {
  const usage = read(snapshot)
  const error = read(loadError)

  return (
    <Stack gap="md">
      <Heading>Subscription Usage</Heading>
      {error !== null ? (
        <>
          <Callout tone="danger">
            <Text>{error}</Text>
          </Callout>
          <Button onPress={() => void load()}>Retry</Button>
        </>
      ) : usage === null || (usage.providers.length === 0 && usage.updatedAt === null) ? (
        <Text muted>Checking usage…</Text>
      ) : (
        usage.providers.map((provider) => <ProviderCard key={provider.id} usage={provider} />)
      )}
    </Stack>
  )
}
