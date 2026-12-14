import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

test('lists previews for the focused workspace and opens one', async () => {
  const opened: string[] = []
  const host = mockHost({
    requests: {
      'previews.list': () => ({
        previews: [{ path: 'q.agent.html', title: 'Deploy?', answered: false, modifiedAt: 1 }],
        truncated: false
      }),
      'previews.open': ({ path }) => {
        opened.push(path)
        return { opened: true }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: { workspaceId: 'w1', branch: 'main', displayName: 'w', terminals: [] } })
  await view.press({ type: 'ListItem' })
  assert.deepEqual(opened, ['q.agent.html'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
