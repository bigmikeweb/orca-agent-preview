// The full-pane custom editor for *.agent.html. It renders the file in a sandboxed iframe (agent
// scripts run, no same-origin access) and writes form submits back into the file as the
// #orca-response block, which the agent reads.
import { BASE_CSS, bridge, THEME_VARS } from './bridge'
import { parseResponse, upsertResponse, type FieldValue, type PreviewResponse } from './response'

type FromFrame =
  | { type: 'orca-preview:ready' }
  | { type: 'orca-preview:submit'; action: string; values: Record<string, FieldValue> }

const api = orca.document
if (!api) throw new Error('this file runs as a custom editor')

/** An outside write (the agent) wins; a response we were still sending is re-applied on top. */
const merge = (base: string, outside: string, mine: string): string => {
  const r = mine === base ? null : parseResponse(mine)
  return r ? upsertResponse(outside, r) : outside
}

document.body.innerHTML = `
<style>
  html,body{margin:0;height:100%;background:var(--orca-background);color:var(--orca-foreground);font:13px var(--orca-font-sans,system-ui)}
  body{display:flex;flex-direction:column}
  #bar{display:none;align-items:center;gap:10px;padding:6px 12px;border-bottom:1px solid var(--orca-border);background:var(--orca-muted)}
  #bar.on{display:flex}
  #bar span{flex:1}
  #bar button{font:inherit;padding:3px 10px;border:1px solid var(--orca-border);border-radius:var(--orca-radius,6px);background:var(--orca-secondary);color:var(--orca-secondary-foreground);cursor:pointer}
  iframe{flex:1;width:100%;border:0;background:var(--orca-background)}
</style>
<div id="bar" role="status"><span></span><button type="button">Edit</button></div>
<iframe sandbox="allow-scripts allow-forms allow-modals" title="Agent preview"></iframe>`
const bar = document.getElementById('bar')!
const barText = bar.querySelector('span')!
const editButton = bar.querySelector('button')!
const frame = document.querySelector('iframe')!

const session = await api.session<string>({ merge })
let response: PreviewResponse | null = parseResponse(session.value)
let locked = response !== null

const send = (message: object) => frame.contentWindow?.postMessage(message, '*')

const sendTheme = () => {
  const css = getComputedStyle(document.documentElement)
  const vars = Object.fromEntries(THEME_VARS.map((k) => [k, css.getPropertyValue(k).trim()]))
  send({ type: 'orca-preview:theme', vars, scheme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' })
}

const sync = () => {
  bar.classList.toggle('on', response !== null)
  if (response) {
    const when = new Date(response.submittedAt).toLocaleString()
    barText.textContent = locked
      ? `Submitted “${response.action}” · ${when}`
      : 'Editing your response. Submit again to replace it.'
  }
  editButton.hidden = !locked || session.readOnly
  send({ type: 'orca-preview:state', values: response?.values, locked: locked || session.readOnly })
}

const render = (html: string) => {
  frame.srcdoc =
    `<!doctype html><meta charset="utf-8"><style>${BASE_CSS}</style>` +
    `<script>(${bridge.toString()})()</script>\n${html}`
}

addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow) return
  const m = e.data as FromFrame
  if (m.type === 'orca-preview:ready') {
    sendTheme()
    sync()
  } else if (m.type === 'orca-preview:submit' && !locked && !session.readOnly) {
    response = { action: m.action, values: m.values, submittedAt: new Date().toISOString() }
    locked = true
    session.change(upsertResponse(session.value, response))
    void session.flush().catch((err: unknown) => console.error('[agent-preview] write failed', err))
    sync()
  }
})

editButton.addEventListener('click', () => {
  locked = false
  sync()
})

session.onReplace((html) => {
  response = parseResponse(html)
  locked = response !== null
  render(html)
})
orca.on('theme', sendTheme)

render(session.value)
