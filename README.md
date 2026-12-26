# Agent Preview

An Orca plugin that gives agents a full-pane HTML surface for context, info, forms and responses.

- **Full-pane editor** (`src/editor.ts`): any `*.agent.html` file opens in an editor tab, rendered
  in a sandboxed iframe (agent scripts run, no network, no access to Orca). A base stylesheet
  follows Orca's theme. Form submits are written back into the file as a
  `<script type="application/json" id="orca-response">` block. The form then locks, with an Edit
  button to resubmit. A resubmit moves the replaced answer to the end of a
  `<script type="application/json" id="orca-response-history">` array, oldest first, and
  `orca-response` holds only the newest answer. The bar above the page lists the earlier answers,
  newest first and read-only, under `History (N)`. An agent that rewrites the file drops the history
  unless it copies that block over.
- **Sidebar panel** (`src/panel.tsx` + `src/worker.ts`): "Agent Previews" lists the focused
  workspace's previews, newest first, with pending/answered status. Click one to open it.
- **Agent skill** (`skills/agent-preview/`): teaches agents the convention, plus
  `wait-response.sh` to block until the user answers.

## Agent flow

```sh
mkdir -p .orca-preview && $EDITOR .orca-preview/deploy.agent.html   # agent writes HTML
orca file open .orca-preview/deploy.agent.html --focus
skills/agent-preview/wait-response.sh .orca-preview/deploy.agent.html   # prints response JSON
```

See `examples/deploy-approval.agent.html`.

## Install the skill for agents

```sh
ln -s "$PWD/skills/agent-preview" ~/.claude/skills/agent-preview
```

## Develop

```sh
npx -y -p typescript tsc -p .     # type-check (no build step; Orca transpiles on load)
orca plugin test .                # response, history, wait script, worker and panel tests
orca plugin check .               # validate + render the panel
orca plugin dev watch . --check   # load into Orca (needs --approve: trusted worker)
```

Access it asks for: `workspace:read` (find the workspace path), `workspace:write` (open a
preview tab from the sidebar), `agent:read` (refresh when an agent finishes).
