// The full-pane custom editor for *.agent.html. It renders the file in a sandboxed iframe (agent
// scripts run, no same-origin access) and writes form submits back into the file as the
// #orca-response block, which the agent reads. Replaced answers move to #orca-response-history.
import { BASE_CSS, bridge, THEME_VARS } from './bridge'
import { formatTime, historyHtml } from './history'
import { mergeResponse, parseHistory, parseResponse, upsertResponse, type FieldValue, type PreviewResponse } from './response'

type FromFrame =
  | { type: 'orca-preview:ready' }
  | { type: 'orca-preview:submit'; action: string; values: Record<string, FieldValue> }

const api = orca.document
if (!api) throw new Error('this file runs as a custom editor')

document.body.innerHTML = `
<style>
  html,body{margin:0;height:100%;background:var(--orca-background);color:var(--orca-foreground);font:13px var(--orca-font-sans,system-ui)}
  body{display:flex;flex-direction:column}
  #bar{display:none;flex:none;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:6px 12px;border-bottom:1px solid var(--orca-border);background:var(--orca-muted)}
  #bar.on{display:flex}
  #status{flex:1;min-width:0;overflow-wrap:anywhere}
  #history{flex:0 0 100%;min-width:0}
  #status:empty,#history:empty{display:none}
  #history summary{width:fit-content;cursor:pointer;color:var(--orca-muted-foreground)}
  #history summary:focus-visible{outline:2px solid var(--orca-ring);outline-offset:1px}
  #history ol{list-style:none;margin:6px 0 0;padding:0;max-height:min(40vh,320px);overflow:auto;overflow-wrap:anywhere}
  #history li{padding:6px 0;border-top:1px solid var(--orca-border)}
  #history dl{display:grid;grid-template-columns:fit-content(35%) minmax(0,1fr);gap:2px 12px;margin:4px 0 0}
  #history dt{color:var(--orca-muted-foreground)}
  #history dd{margin:0;white-space:pre-wrap}
  #bar button{font:inherit;padding:3px 10px;border:1px solid var(--orca-border);border-radius:var(--orca-radius,6px);background:var(--orca-secondary);color:var(--orca-secondary-foreground);cursor:pointer}
  iframe{flex:1;width:100%;border:0;background:var(--orca-background)}
</style>
<div id="bar"><span id="status" role="status"></span><button type="button">Edit</button><div id="history"></div></div>
<iframe sandbox="allow-scripts allow-forms allow-modals" title="Agent preview"></iframe>`
const bar = document.getElementById('bar')!
const barText = document.getElementById('status')!
const historyBox = document.getElementById('history')!
const editButton = bar.querySelector('button')!
const frame = document.querySelector('iframe')!

const session = await api.session<string>({ merge: mergeResponse })
let response: PreviewResponse | null = parseResponse(session.value)
let locked = response !== null

const send = (message: object) => frame.contentWindow?.postMessage(message, '*')

const sendTheme = () => {
  const css = getComputedStyle(document.documentElement)
  const vars = Object.fromEntries(THEME_VARS.map((k) => [k, css.getPropertyValue(k).trim()]))
  send({ type: 'orca-preview:theme', vars, scheme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' })
}

let shownHistory = ''
/** Leaves an unchanged list alone, so it keeps its scroll position; a changed one stays open. */
const showHistory = (html: string) => {
  if (html === shownHistory) return
  const open = historyBox.querySelector('details')?.open ?? false
  shownHistory = html
  historyBox.innerHTML = html
  historyBox.querySelector('details')?.toggleAttribute('open', open)
}

const statusText = (): string => {
  if (!response) return ''
  return locked
    ? `Submitted “${response.action}” · ${formatTime(response.submittedAt)}`
    : 'Editing your response. Submit again to send a new answer; the current one moves to History.'
}

/** Needs only the file, so it never waits for the page in the iframe to load. */
const refreshBar = () => {
  const history = historyHtml(parseHistory(session.value))
  bar.classList.toggle('on', response !== null || history !== '')
  barText.textContent = statusText()
  showHistory(history)
  editButton.hidden = !locked || session.readOnly
}

const sync = () => {
  refreshBar()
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
  refreshBar()
  render(html)
})
orca.on('theme', sendTheme)

refreshBar()
render(session.value)
