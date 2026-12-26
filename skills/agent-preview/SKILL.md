---
name: agent-preview
description: >-
  Show the user rich HTML in a full Orca pane (context, summaries, diffs, tables, diagrams) and
  collect answers through HTML forms, via the Agent Preview plugin. Use when working inside Orca
  and a reply would be clearer as a page than as terminal text, or when you need structured input
  from the user (approve/reject, pick options, fill fields). Needs the agent-preview Orca plugin.
---

# Agent Preview

The Agent Preview plugin renders any `*.agent.html` file full-pane in an Orca editor tab. Form
submits are written back into the same file, so you read the user's answer from disk.

## Show something

1. Write a self-contained HTML file whose name ends in `.agent.html`. The convention is
   `.orca-preview/<slug>.agent.html` at the worktree root. Add `.orca-preview/` to `.gitignore`
   if it is missing.
2. Open it: `orca file open .orca-preview/<slug>.agent.html --focus`
3. The sidebar panel "Agent Previews" lists every preview in the workspace with pending/answered
   status.

Rules for the HTML:

- Give it a `<title>`. The sidebar shows it.
- There is no network. Inline all CSS, JS, SVG and images (data: URIs). External URLs do not load.
- Plain semantic HTML already looks right. A base stylesheet on Orca's theme (light and dark)
  styles headings, tables, code, forms and buttons. Your own CSS overrides it. Use the theme
  variables for colors: `var(--orca-foreground)`, `--orca-background`, `--orca-muted`,
  `--orca-muted-foreground`, `--orca-border`, `--orca-primary`, `--orca-primary-foreground`,
  `--orca-destructive`, `--orca-font-mono`.
- Scripts run in a sandboxed iframe. There is no access to Orca, storage or the parent page.

## Ask for input

Use a normal `<form>`. Every field needs a `name`. Give each submit button a `name`; that becomes
the `action`.

```html
<form>
  <label for="env">Environment</label>
  <select id="env" name="env"><option>staging</option><option>prod</option></select>
  <label><input type="checkbox" name="checks" value="migrate"> Run migrations</label>
  <textarea name="notes"></textarea>
  <button type="submit" name="approve">Approve</button>
  <button type="submit" name="reject">Reject</button>
</form>
```

From your own script you can also call `orcaPreview.submit('<action>', { key: 'value' })`.

On submit, the plugin writes this block into the file. It always holds only the newest answer:

```html
<script type="application/json" id="orca-response">
{"action":"approve","values":{"env":"staging","checks":["migrate"],"notes":""},"submittedAt":"2026-12-14T22:40:00.000Z"}
</script>
```

A field with several checked values becomes an array. The form then locks. The user can press
Edit and submit again. The new answer then takes the block, and the answer it replaced moves to
the end of a second block, a JSON array with the oldest answer first:

```html
<script type="application/json" id="orca-response-history">
[{"action":"reject","values":{"env":"prod","notes":""},"submittedAt":"2026-12-14T22:31:00.000Z"}]
</script>
```

Read `orca-response` for the answer to act on. The history block is there only after a resubmit.
Rewriting the file drops the history unless you copy the `orca-response-history` block into the
new version unchanged.

## Wait for the answer

Right after you open the file, block on the response:

```sh
<this skill's dir>/wait-response.sh .orca-preview/<slug>.agent.html 1800
```

It prints the response JSON and exits 0, or exits 2 on timeout. Tell the user in the terminal
that a form is waiting in the preview tab. Do not wait silently.

To ask a follow-up, write a new file, or rewrite the same file without the `orca-response` block.
That answer is then gone from the file; copy the `orca-response-history` block over to keep the
earlier ones.
Rewriting the file reloads the open tab.
