import { assert, mockEditorHost, test } from 'orca/testing'
import { formatTime, historyHtml } from './history'
import { parseHistory, parseResponse, upsertResponse, type PreviewResponse } from './response'

const answer = (n: number): PreviewResponse => ({
  action: `answer-${n}`,
  values: { env: `env-${n}`, tags: ['a', `${n}`] },
  submittedAt: `2026-12-14T22:4${n}:00.000Z`
})
const [first, second, third] = [answer(1), answer(2), answer(3)]
const plainTime = (submittedAt: string) => `at ${submittedAt}`

test('C5: without earlier answers there is no control', () => {
  assert.equal(historyHtml([]), '')
})

test('C5: lists action, time and values, newest first', () => {
  const item = (n: number) =>
    `<li><b>answer-${n}</b> · <span title="2026-12-14T22:4${n}:00.000Z">at 2026-12-14T22:4${n}:00.000Z</span>` +
    `<dl><dt>env</dt><dd>env-${n}</dd><dt>tags</dt><dd>a, ${n}</dd></dl></li>`
  assert.equal(
    historyHtml([first, second, third], plainTime),
    `<details><summary>History (3)</summary><ol>${item(3)}${item(2)}${item(1)}</ol></details>`
  )
})

test('C5: an answer without values has no value list', () => {
  const html = historyHtml([{ ...first, values: {} }], plainTime)
  assert.ok(html.includes('History (1)'))
  assert.ok(!html.includes('<dl>'))
})

test('C5: formats the time in the given zone, and survives any string', () => {
  // Newer ICU data puts a narrow no-break space before AM/PM.
  const time = (zone: string) => formatTime(first.submittedAt, 'en-US', zone).replace(/\s/g, ' ')
  assert.equal(time('UTC'), '12/14/2026, 10:41:00 PM')
  assert.equal(time('Asia/Tokyo'), '12/15/2026, 7:41:00 AM')
  for (const bad of ['', 'yesterday', 'Invalid Date', '2026-99-99T00:00:00Z']) {
    assert.equal(formatTime(bad), 'Unknown time')
    assert.ok(historyHtml([{ ...first, submittedAt: bad }]).includes('>Unknown time</span>'))
  }
})

const attack = `</script><img src=x onerror="alert(1)">'&amp;`
const escapedAttack = '&lt;/script&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;amp;'

test('C6: text from the file is escaped in every place', () => {
  const hostile: PreviewResponse = {
    action: attack,
    values: { [attack]: attack, list: [attack, attack] },
    submittedAt: attack
  }
  // Through the file, as the editor reads it.
  const file = upsertResponse(upsertResponse('<p>page</p>', hostile), second)
  const html = historyHtml(parseHistory(file), (submittedAt) => submittedAt)
  assert.equal(
    html,
    `<details><summary>History (1)</summary><ol><li><b>${escapedAttack}</b> · ` +
      `<span title="${escapedAttack}">${escapedAttack}</span><dl><dt>${escapedAttack}</dt><dd>${escapedAttack}</dd>` +
      `<dt>list</dt><dd>${escapedAttack}, ${escapedAttack}</dd></dl></li></ol></details>`
  )
})

/** The few DOM parts the editor uses. `details` appears once a list is written, and starts closed. */
const fakeDom = () => {
  const element = () => {
    const classes = new Set<string>()
    const clicks: (() => void)[] = []
    let html = ''
    let details: { open: boolean; toggleAttribute(name: string, on: boolean): void } | null = null
    return {
      writes: 0,
      textContent: '',
      hidden: false,
      srcdoc: '',
      contentWindow: { postMessage() {} },
      classList: { toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)), contains: (name: string) => classes.has(name) },
      get innerHTML() {
        return html
      },
      set innerHTML(next: string) {
        html = next
        this.writes += 1
        details = next.includes('<details>')
          ? {
              open: false,
              toggleAttribute(_name, on) {
                this.open = on
              }
            }
          : null
      },
      querySelector: (selector: string): unknown => (selector === 'details' ? details : button),
      addEventListener: (_type: string, handler: () => void) => void clicks.push(handler),
      click: () => clicks.forEach((handler) => handler())
    }
  }
  const button: ReturnType<typeof element> = element()
  const [body, bar, status, history, frame] = [element(), element(), element(), element(), element()]
  const byId: Record<string, unknown> = { bar, status, history }
  const handlers: ((e: object) => void)[] = []
  const globals = {
    document: {
      body,
      documentElement: { classList: { contains: () => false } },
      getElementById: (id: string) => byId[id] ?? null,
      querySelector: () => frame
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    addEventListener: (_type: string, handler: (e: object) => void) => void handlers.push(handler)
  }
  const fromFrame = (data: object) => handlers.forEach((handler) => handler({ source: frame.contentWindow, data }))
  return { globals, bar, status, history, button, fromFrame }
}

test('C5: the bar shows the history without a current answer, and refreshes it on every change', async () => {
  const historyOnly = upsertResponse(upsertResponse('<p>page</p>', first), second).replace(
    /<script type="application\/json" id="orca-response">[\s\S]*?<\/script>/,
    ''
  )
  assert.equal(parseResponse(historyOnly), null)
  assert.deepEqual(parseHistory(historyOnly), [first])

  const { globals, bar, status, history, button, fromFrame } = fakeDom()
  const before = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  const host = mockEditorHost({ text: historyOnly })
  const details = () => history.querySelector('details') as { open: boolean } | null
  const ready = () => fromFrame({ type: 'orca-preview:ready' })
  const submit = (action: string) => fromFrame({ type: 'orca-preview:submit', action, values: {} })
  try {
    for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
    await import('./editor')
    ready()
    assert.ok(bar.classList.contains('on'), 'the bar shows')
    assert.ok(history.innerHTML.includes('History (1)'))
    assert.equal(status.textContent, '')
    assert.equal(button.hidden, true)

    details()!.open = true
    submit('third')
    assert.equal(history.writes, 1, 'an unchanged list is left alone')
    assert.equal(details()?.open, true)

    button.click()
    assert.ok(status.textContent.includes('moves to History'))
    submit('fourth')
    assert.ok(history.innerHTML.includes('History (2)'))
    assert.ok(history.innerHTML.indexOf('<b>third</b>') < history.innerHTML.indexOf('<b>answer-1</b>'))
    assert.equal(details()?.open, true, 'a changed list stays open')
    await host.flush()
    assert.ok(host.text?.includes('fourth'), 'the file holds the answer')

    host.replace(historyOnly)
    await new Promise((resolve) => setTimeout(resolve, 0))
    ready()
    assert.ok(history.innerHTML.includes('History (1)'), 'follows an outside change')
    host.replace('<p>rewritten</p>')
    await new Promise((resolve) => setTimeout(resolve, 0))
    ready()
    assert.equal(history.innerHTML, '')
    assert.ok(!bar.classList.contains('on'), 'without answers the bar hides')
  } finally {
    // An edit still waiting when the host goes away would keep the test process running.
    await host.flush().catch(() => undefined)
    host.dispose()
    for (const [k, old] of Object.entries(before)) {
      if (old) Object.defineProperty(globalThis, k, old)
      else Reflect.deleteProperty(globalThis, k)
    }
  }
})

test('C5: the bar is right on load and after an outside change, before the page in the iframe is ready', async () => {
  const older = upsertResponse(upsertResponse('<p>old page</p>', first), second)
  const newer = upsertResponse(upsertResponse(upsertResponse('<p>new page</p>', second), third), answer(4))

  const { globals, bar, status, history, button } = fakeDom()
  const messages: object[] = []
  const frame = globals.document.querySelector()
  Object.assign(frame.contentWindow, { postMessage: (message: object) => void messages.push(message) })
  const before = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  const host = mockEditorHost({ text: older })
  const replace = async (text: string) => {
    host.replace(text)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  try {
    for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
    // The query makes this a second copy of the editor; the plain path is already loaded by the test above.
    // @ts-expect-error TypeScript does not resolve a path with a query.
    await import('./editor?before-ready')
    assert.ok(frame.srcdoc.includes('old page'))
    assert.ok(bar.classList.contains('on'), 'the bar shows on load')
    assert.ok(status.textContent.includes('answer-2'))
    assert.ok(history.innerHTML.includes('History (1)'))
    assert.ok(history.innerHTML.includes('<b>answer-1</b>'))
    assert.equal(button.hidden, false)

    await replace(newer)
    assert.ok(frame.srcdoc.includes('new page'))
    assert.ok(status.textContent.includes('answer-4'), 'the status follows the new file')
    assert.ok(history.innerHTML.includes('History (2)'), 'the history follows the new file')
    assert.ok(!history.innerHTML.includes('<b>answer-1</b>'))

    await replace('<p>rewritten</p>')
    assert.ok(!bar.classList.contains('on'), 'without answers the bar hides')
    assert.equal(history.innerHTML, '')
    assert.equal(button.hidden, true)

    assert.deepEqual(messages, [], 'no page gets a message before it is ready')
  } finally {
    host.dispose()
    for (const [k, old] of Object.entries(before)) {
      if (old) Object.defineProperty(globalThis, k, old)
      else Reflect.deleteProperty(globalThis, k)
    }
  }
})
