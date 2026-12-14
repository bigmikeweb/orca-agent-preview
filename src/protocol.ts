// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

export type PreviewEntry = {
  /** Relative to the workspace root, with forward slashes. */
  path: string
  title: string
  answered: boolean
  /** The response action, when answered. */
  action?: string
  modifiedAt: number
}

declare module 'orca' {
  interface PluginRequests {
    /** Every *.agent.html in a workspace, newest first. */
    'previews.list': { input: { workspaceId: string }; output: { previews: PreviewEntry[]; truncated: boolean } }
    /** Opens one in an editor tab. */
    'previews.open': { input: { workspaceId: string; path: string }; output: { opened: boolean } }
  }
}
