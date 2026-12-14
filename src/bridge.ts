// What the editor injects ahead of the agent's HTML inside the sandboxed iframe: a zero-specificity
// base stylesheet on Orca's theme variables, and a bridge script that turns form submits into
// postMessage calls. The iframe has no same-origin access, so messages are the only channel.

export const THEME_VARS = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted',
  'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'destructive-foreground',
  'border', 'input', 'ring', 'radius', 'font-sans', 'font-mono'
].map((n) => `--orca-${n}`)

// :where() keeps every rule at zero specificity, so any agent CSS wins.
export const BASE_CSS = `
:where(html){color-scheme:light dark;background:var(--orca-background);color:var(--orca-foreground);font:14px/1.55 var(--orca-font-sans,system-ui,sans-serif)}
:where(body){margin:0;padding:24px 32px;max-width:980px}
:where(h1,h2,h3,h4){line-height:1.25;margin:1.2em 0 .5em}
:where(h1:first-child,h2:first-child){margin-top:0}
:where(a){color:var(--orca-primary)}
:where(code,pre,kbd,samp){font-family:var(--orca-font-mono,ui-monospace,monospace);font-size:.92em}
:where(code){background:var(--orca-muted);padding:.1em .35em;border-radius:4px}
:where(pre){background:var(--orca-muted);padding:12px 14px;border-radius:var(--orca-radius,6px);overflow:auto}
:where(pre code){background:none;padding:0}
:where(table){border-collapse:collapse;width:100%;margin:1em 0}
:where(th,td){border:1px solid var(--orca-border);padding:6px 10px;text-align:left;vertical-align:top}
:where(th){background:var(--orca-muted);font-weight:600}
:where(hr){border:0;border-top:1px solid var(--orca-border);margin:1.5em 0}
:where(blockquote){margin:1em 0;padding:.25em 1em;border-left:3px solid var(--orca-border);color:var(--orca-muted-foreground)}
:where(fieldset){border:1px solid var(--orca-border);border-radius:var(--orca-radius,6px);padding:12px 16px;margin:0 0 16px}
:where(legend){padding:0 6px;font-weight:600}
:where(label){display:block;margin:.7em 0 .25em;font-weight:500}
:where(input:not([type=checkbox],[type=radio],[type=submit],[type=button],[type=reset],[type=range],[type=color]),select,textarea){box-sizing:border-box;width:100%;max-width:560px;padding:6px 8px;border:1px solid var(--orca-input);border-radius:var(--orca-radius,6px);background:var(--orca-background);color:inherit;font:inherit}
:where(textarea){min-height:5em;resize:vertical}
:where(input,select,textarea,button):focus-visible{outline:2px solid var(--orca-ring);outline-offset:1px}
:where(button,input[type=submit],input[type=button],input[type=reset]){padding:6px 14px;margin:14px 8px 0 0;border:1px solid var(--orca-border);border-radius:var(--orca-radius,6px);background:var(--orca-secondary);color:var(--orca-secondary-foreground);font:inherit;cursor:pointer}
:where(button[type=submit],button:not([type]),input[type=submit]){background:var(--orca-primary);color:var(--orca-primary-foreground);border-color:transparent}
:where(:disabled){opacity:.6;cursor:not-allowed}
`

/** Runs inside the iframe; serialized with toString(), so it must not reference anything outside. */
export function bridge(): void {
  type Values = Record<string, string | string[]>
  let locked = false
  const post = (message: object) => parent.postMessage(message, '*')

  const submit = (action?: string, values?: Values) => {
    if (!locked) post({ type: 'orca-preview:submit', action: String(action || 'submit'), values: values ?? {} })
  }
  ;(window as unknown as { orcaPreview: object }).orcaPreview = { submit }

  const collect = (form: HTMLFormElement): Values => {
    const values: Values = {}
    new FormData(form).forEach((value, key) => {
      if (typeof value !== 'string') return
      const prev = values[key]
      values[key] = prev === undefined ? value : ([] as string[]).concat(prev, value)
    })
    return values
  }

  document.addEventListener(
    'submit',
    (e) => {
      e.preventDefault()
      const form = e.target as HTMLFormElement
      const by = (e as SubmitEvent).submitter as HTMLButtonElement | null
      submit(by?.name || by?.value || form.getAttribute('name') || 'submit', collect(form))
    },
    true
  )

  const fill = (values: Values) => {
    for (const [name, value] of Object.entries(values)) {
      const vs = ([] as string[]).concat(value)
      document.getElementsByName(name).forEach((node) => {
        const el = node as HTMLInputElement
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = vs.includes(el.value)
        else if (node instanceof HTMLSelectElement && node.multiple)
          Array.from(node.options).forEach((o) => (o.selected = vs.includes(o.value)))
        else if (!['file', 'submit', 'button', 'reset'].includes(el.type)) el.value = vs[0] ?? ''
      })
    }
  }

  const setLocked = (next: boolean) => {
    locked = next
    document.documentElement.toggleAttribute('data-orca-locked', next)
    document.querySelectorAll<HTMLInputElement>('input,select,textarea,button').forEach((el) => {
      if (next && !el.disabled) {
        el.dataset.orcaLock = ''
        el.disabled = true
      } else if (!next && el.dataset.orcaLock !== undefined) {
        el.disabled = false
        delete el.dataset.orcaLock
      }
    })
  }

  addEventListener('message', (e) => {
    if (e.source !== parent) return
    const m = e.data as { type: string; vars?: Record<string, string>; scheme?: string; values?: Values; locked?: boolean }
    if (m.type === 'orca-preview:theme') {
      const root = document.documentElement.style
      Object.entries(m.vars ?? {}).forEach(([k, v]) => root.setProperty(k, v))
      root.colorScheme = m.scheme ?? ''
    } else if (m.type === 'orca-preview:state') {
      if (m.values) fill(m.values)
      setLocked(Boolean(m.locked))
    }
  })

  const ready = () => post({ type: 'orca-preview:ready' })
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', ready)
  else ready()
}
