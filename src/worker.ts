// Lists *.agent.html files in the focused workspace for the sidebar and opens them on click.
// The worker has Node's fs; the editor and panel do not.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { PreviewEntry } from './protocol'
import { parseResponse, parseTitle } from './response'

export const SUFFIX = '.agent.html'
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.venv', 'vendor'])
// ponytail: bounded full walk; add a file watcher or index if worktrees get huge.
const MAX_DIRS = 4000

/** Paths of every *.agent.html under root, skipping dependency/build dirs and dot dirs other than .orca-preview. */
export async function findPreviews(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = []
  const queue = [root]
  let seen = 0
  while (queue.length > 0 && seen < MAX_DIRS) {
    const dir = queue.shift()!
    seen++
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && (!e.name.startsWith('.') || e.name === '.orca-preview')) queue.push(join(dir, e.name))
      } else if (e.isFile() && e.name.toLowerCase().endsWith(SUFFIX) && e.name.length > SUFFIX.length) {
        files.push(join(dir, e.name))
      }
    }
  }
  return { files, truncated: queue.length > 0 }
}

async function describe(root: string, file: string): Promise<PreviewEntry | null> {
  try {
    const [html, info] = await Promise.all([readFile(file, 'utf8'), stat(file)])
    const response = parseResponse(html)
    const path = relative(root, file).split(sep).join('/')
    return {
      path,
      title: parseTitle(html) ?? path.split('/').pop()!,
      answered: response !== null,
      ...(response ? { action: response.action } : {}),
      modifiedAt: info.mtimeMs
    }
  } catch {
    return null
  }
}

async function workspaceRoot(orca: OrcaWorkerApi, workspaceId: string): Promise<string | null> {
  const { workspaces } = await orca.host.call('workspace.list')
  return workspaces.find((w) => w.id === workspaceId)?.path ?? null
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('previews.list', async ({ workspaceId }) => {
    const root = await workspaceRoot(orca, workspaceId)
    if (!root) return { previews: [], truncated: false }
    const { files, truncated } = await findPreviews(root)
    const previews = (await Promise.all(files.map((f) => describe(root, f))))
      .filter((p): p is PreviewEntry => p !== null)
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
    return { previews, truncated }
  })

  orca.panels.handle('previews.open', async ({ workspaceId, path }) => {
    if (path.split('/').includes('..') || !path.toLowerCase().endsWith(SUFFIX)) return { opened: false }
    await orca.host.call('editor.open', { workspaceId, path })
    return { opened: true }
  })
}
