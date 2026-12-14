// Sidebar list of the focused workspace's agent previews. Refreshes when focus moves, when an
// agent changes status (it may have written one), and on demand.
import {
  atom,
  Badge,
  EmptyState,
  IconButton,
  List,
  ListItem,
  on,
  plugin,
  read,
  Row,
  set,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { PreviewEntry } from './protocol'

const workspaceId = atom<string | null>(null)
const previews = atom<PreviewEntry[] | null>(null)
const truncated = atom(false)

async function refresh(): Promise<void> {
  const id = read(workspaceId)
  if (!id) return set(previews, [])
  const answer = await plugin.request('previews.list', { workspaceId: id })
  set(previews, answer.previews)
  set(truncated, answer.truncated)
}

const open = (path: string) => {
  const id = read(workspaceId)
  if (id) void plugin.request('previews.open', { workspaceId: id, path })
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => {
      set(workspaceId, context?.workspaceId ?? null)
      void refresh()
    }),
    on('agent.status.changed', ({ state }) => {
      if (state !== 'working') void refresh()
    })
  )
}

export default function Panel() {
  const list = read(previews)
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Text weight="semibold">Agent previews</Text>
        <IconButton icon="refresh" label="Refresh" variant="ghost" size="sm" onPress={refresh} />
      </Row>
      {list === null ? (
        <Text muted size="sm">Loading…</Text>
      ) : list.length === 0 ? (
        <EmptyState
          icon="file-text"
          title="No previews yet"
          description="Agents write *.agent.html files and open them with `orca file open`."
        />
      ) : (
        <List label="Previews">
          {list.map((p) => (
            <ListItem title={p.title} description={p.path} icon="file-text" onPress={() => open(p.path)}>
              <Badge tone={p.answered ? 'success' : 'warning'}>{p.answered ? p.action ?? 'answered' : 'pending'}</Badge>
            </ListItem>
          ))}
        </List>
      )}
      {read(truncated) ? <Text muted size="xs">Large workspace: some folders were not searched.</Text> : null}
    </Stack>
  )
}
