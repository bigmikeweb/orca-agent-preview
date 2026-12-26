import { assert, mockEditorHost, test } from 'orca/testing'
import {
  mergeResponse,
  parseHistory,
  parseResponse,
  parseTitle,
  upsertResponse,
  type PreviewResponse
} from './response'

const r: PreviewResponse = {
  action: 'approve',
  values: { env: 'staging', tags: ['a', 'b'], note: '</script><b>x' },
  submittedAt: '2026-12-14T22:40:00.000Z'
}

test('round-trips a response inserted before </body>', () => {
  const html = '<html><body><form></form></body></html>'
  const out = upsertResponse(html, r)
  assert.ok(out.indexOf('orca-response') < out.indexOf('</body>'))
  assert.ok(!out.includes('</script><b>'), 'payload cannot close the script')
  assert.deepEqual(parseResponse(out), r)
})

test('replaces an existing block instead of adding a second', () => {
  const once = upsertResponse('<p>hi</p>', r)
  const twice = upsertResponse(once, { ...r, action: 'reject' })
  assert.equal(twice.match(/id="orca-response"/g)?.length, 1)
  assert.equal(parseResponse(twice)?.action, 'reject')
})

test('ignores missing or malformed blocks', () => {
  assert.equal(parseResponse('<p>none</p>'), null)
  assert.equal(parseResponse('<script type="application/json" id="orca-response">{bad</script>'), null)
  assert.equal(parseResponse('<script id="orca-response">{"action":1}</script>'), null)
})

test('reads the title', () => {
  assert.equal(parseTitle('<head><title>\n Deploy   plan </title></head>'), 'Deploy plan')
  assert.equal(parseTitle('<p>no title</p>'), null)
})

const answer = (n: number): PreviewResponse => ({
  action: `answer-${n}`,
  values: { note: `</script><b>${n}`, tags: ['a', `${n}`] },
  submittedAt: `2026-12-14T22:4${n}:00.000Z`
})
const [first, second, third] = [answer(1), answer(2), answer(3)]
const submitAll = (html: string, ...answers: PreviewResponse[]) => answers.reduce(upsertResponse, html)
const page = '<html><body><p>old page</p></body></html>'
const rewritten = '<html><body><p>new page</p></body></html>'
const count = (html: string, id: string) => html.split(`id="${id}"`).length - 1

/** The page around the blocks, the newest answer, the history, and one block of each. */
const assertFile = (html: string, text: string, newest: PreviewResponse, history: PreviewResponse[]) => {
  assert.ok(html.includes(text), `keeps ${text}`)
  assert.deepEqual(parseResponse(html), newest)
  assert.deepEqual(parseHistory(html), history)
  assert.equal(count(html, 'orca-response'), 1)
  assert.equal(count(html, 'orca-response-history'), 1)
}

test('C2: three submits keep each replaced answer, oldest first, beside the newest', () => {
  const one = submitAll(page, first)
  assert.deepEqual(parseHistory(one), [])
  assert.equal(count(one, 'orca-response-history'), 0)
  assertFile(submitAll(one, second), 'old page', second, [first])
  const three = submitAll(one, second, third)
  assertFile(three, 'old page', third, [first, second])
  assert.ok(!three.includes('</script><b>'), 'history cannot close its script')
})

test('C2: the orca-response block keeps its exact format', () => {
  const expected = `<script type="application/json" id="orca-response">\n${JSON.stringify(second, null, 1).replace(/</g, '\\u003c')}\n</script>`
  assert.ok(submitAll(page, first, second).includes(expected))
})

test('C2: writing the same answer again adds nothing to the history', () => {
  const two = submitAll(page, first, second)
  assert.equal(upsertResponse(two, second), two)
  const reordered: PreviewResponse = {
    submittedAt: second.submittedAt,
    values: Object.fromEntries(Object.entries(second.values).reverse()),
    action: second.action
  }
  assertFile(upsertResponse(two, reordered), 'old page', second, [first])
})

test('C3: a rewrite without blocks during a submit keeps the page, the new and the replaced answers', () => {
  const base = submitAll(page, first)
  const merged = mergeResponse(base, rewritten, upsertResponse(base, second))
  assertFile(merged, 'new page', second, [first])
  assert.ok(!merged.includes('old page'))

  const base2 = submitAll(page, first, second)
  assertFile(mergeResponse(base2, rewritten, upsertResponse(base2, third)), 'new page', third, [first, second])
})

test('C3: a page edit that kept the blocks lists no answer twice', () => {
  const base = submitAll(page, first, second)
  const outside = base.replace('old page', 'new page')
  assertFile(mergeResponse(base, outside, upsertResponse(base, third)), 'new page', third, [first, second])
})

test('C3: merging the same submit twice changes nothing', () => {
  const base = submitAll(page, first)
  const mine = upsertResponse(base, second)
  const once = mergeResponse(base, rewritten, mine)
  assert.equal(mergeResponse(base, once, mine), once)
  assertFile(once, 'new page', second, [first])
})

test('C3: an answer only the outside version holds moves to the history', () => {
  const base = submitAll(page, first)
  const merged = mergeResponse(base, upsertResponse(base, second), upsertResponse(base, third))
  assertFile(merged, 'old page', third, [first, second])
})

test('C3: with no pending submit the outside rewrite wins as it is', () => {
  const base = submitAll(page, first, second)
  assert.equal(mergeResponse(base, rewritten, base), rewritten)
})

test('C3: an editor session that hits a conflict saves the merged file', async () => {
  const base = submitAll(page, first)
  const host = mockEditorHost({ text: base })
  try {
    const session = await orca.document!.session<string>({ merge: mergeResponse })
    host.conflictNext(rewritten)
    session.change(upsertResponse(session.value, second))
    await session.flush()
    assertFile(session.value, 'new page', second, [first])
    assert.equal(host.text, session.value)
  } finally {
    host.dispose()
  }
})

const damaged = ['[{bad', '', '{"action":"x"}', 'null']

test('C4: a damaged history block is replaced by one holding the replaced answer', () => {
  for (const body of damaged) {
    const block = `<script type="application/json" id="orca-response-history">${body}</script>`
    const html = submitAll(page, first).replace('<p>', () => `${block}<p>`)
    assert.deepEqual(parseHistory(html), [])
    assertFile(upsertResponse(html, second), 'old page', second, [first])
    assertFile(mergeResponse(html, `${block}${rewritten}`, upsertResponse(html, second)), 'new page', second, [first])
  }
})

test('C4: a history block without its end tag swallows neither the answer nor the page', () => {
  const html = submitAll(page, first).replace('<p>', '<script type="application/json" id="orca-response-history">[{bad<p>')
  const out = submitAll(html, second, third)
  assert.ok(out.includes('old page'))
  assert.deepEqual(parseResponse(out), third)
  assert.deepEqual(parseHistory(out), [first, second])
})

test('C4: one bad entry does not lose the valid ones', () => {
  const html = `${page}<script id="orca-response-history">${JSON.stringify([first, { action: 1 }, null]).replace(/</g, '\\u003c')}</script>`
  assert.deepEqual(parseHistory(html), [first])
})

/** A block an agent wrote by hand, with `<script>` left unescaped in its JSON. */
const rawBlock = (id: string, value: unknown) =>
  `<script type="application/json" id="${id}">${JSON.stringify(value)}</script>`
const raw = (n: number): PreviewResponse => ({ ...answer(n), values: { note: `<script>${n}` } })

test('C2: a valid response block holding a raw <script> is read, replaced in place and kept', () => {
  const html = page.replace('<p>', `${rawBlock('orca-response', raw(1))}<p>`)
  assert.deepEqual(parseResponse(html), raw(1))
  const out = upsertResponse(html, second)
  assertFile(out, 'old page', second, [raw(1)])
  assert.ok(out.indexOf('id="orca-response"') < out.indexOf('old page'), 'replaced in place')
  assertFile(mergeResponse(html, rewritten, out), 'new page', second, [raw(1)])
})

test('C2: a valid history block holding a raw <script> is read and extended', () => {
  const html = submitAll(page, second).replace('<p>', `${rawBlock('orca-response-history', [raw(1)])}<p>`)
  assert.deepEqual(parseHistory(html), [raw(1)])
  assertFile(upsertResponse(html, third), 'old page', third, [raw(1), second])
})

test("C2: only a real id attribute marks a block, so the agent's own scripts survive", () => {
  for (const id of ['orca-response', 'orca-response-history']) {
    for (const tag of [`<script data-id="${id}">init()</script>`, `<script title=' id="${id}"'>init()</script>`]) {
      const out = submitAll(page.replace('<p>', `${tag}<p>`), first, second, third)
      assert.ok(out.includes(tag), tag)
      assert.deepEqual(parseResponse(out), third)
      assert.deepEqual(parseHistory(out), [first, second])
    }
  }
})

test('C4: a response block without its end tag keeps the page, and the new answer comes first', () => {
  const html = page.replace('<p>', '<script type="application/json" id="orca-response">{bad<p>')
    .replace('</body>', '<script>init()</script></body>')
  const out = submitAll(html, first, second)
  assert.ok(out.includes('{bad<p>old page</p><script>init()</script>'))
  assert.deepEqual(parseResponse(out), second)
  assert.deepEqual(parseHistory(out), [first])
  assert.ok(out.indexOf('answer-2') < out.indexOf('{bad'))
})
