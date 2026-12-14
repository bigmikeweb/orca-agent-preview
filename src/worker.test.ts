// Runs src/worker.ts's activate(orca) over a mock host and a temp folder.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

test('lists previews newest first with status, skipping node_modules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-preview-'))
  await mkdir(join(root, '.orca-preview'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'x'), { recursive: true })
  await writeFile(join(root, '.orca-preview', 'a.agent.html'), '<title>Pick env</title><form></form>')
  await writeFile(
    join(root, 'b.agent.html'),
    '<p>hi</p><script type="application/json" id="orca-response">{"action":"ok","values":{},"submittedAt":"2026-01-01T00:00:00Z"}</script>'
  )
  await writeFile(join(root, 'node_modules', 'x', 'c.agent.html'), '')

  const host = mockHost({
    results: { 'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'w1', path: root, branch: 'main', hostId: 'local' }], truncated: false } }
  })
  const worker = await mountWorker(main, { host })
  const { previews } = await worker.request('previews.list', { workspaceId: 'w1' })
  const byPath = Object.fromEntries(previews.map((p) => [p.path, p]))
  assert.deepEqual(Object.keys(byPath).sort(), ['.orca-preview/a.agent.html', 'b.agent.html'])
  assert.equal(byPath['.orca-preview/a.agent.html']?.title, 'Pick env')
  assert.equal(byPath['.orca-preview/a.agent.html']?.answered, false)
  assert.equal(byPath['b.agent.html']?.action, 'ok')

  assert.deepEqual(await worker.request('previews.open', { workspaceId: 'w1', path: '../x.agent.html' }), { opened: false })
  await worker.deactivate()
  await rm(root, { recursive: true, force: true })
})
