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

const ids = ['orca-response', 'orca-response-history'] as const
const openTag = (id: string) => `<script type="application/json" id="${id}">`

/** Page parts that show one of our blocks, or </body>, without holding one. */
const decoys = ids.flatMap((id) => [
  `<script>const e = '<script id="${id}">'; init()</script>`,
  `<SCRIPT>const e = '${openTag(id)}\n{}'; init()</SCRIPT >`,
  `<script>const e = "</body>${openTag(id)}"; init()</script><script>more()</script>`,
  `<!-- ${openTag(id)}\n{"action":"no","values":{},"submittedAt":""}</script> </body> -->`,
  `<style>p::before{content:'<!-- ${openTag(id)}'}</style>`,
  `<textarea>${openTag(id)}</textarea>`,
  `<p title='${openTag(id)}<!--'>x</p>`
])

test('C2, C3: text that looks like a block in a script, comment or attribute is left alone', () => {
  for (const decoy of decoys) {
    const html = page.replace('<p>', () => `${decoy}<p>`) + '<!-- end -->'
    const out = submitAll(html, first, second, third)
    assert.ok(out.includes(decoy), decoy)
    assert.deepEqual(parseResponse(out), third, decoy)
    assert.deepEqual(parseHistory(out), [first, second], decoy)
    assert.ok(out.indexOf('answer-3') > out.indexOf('old page'), decoy)

    const base = submitAll(page, first, second)
    const merged = mergeResponse(base, html, upsertResponse(base, third))
    assert.ok(merged.includes(decoy), decoy)
    assert.deepEqual(parseResponse(merged), third, decoy)
    assert.deepEqual(parseHistory(merged), [first, second], decoy)
  }
})

test('C2: blocks with other quotes, case or attributes are replaced in place', () => {
  for (const [open, close] of [["<script id='ID'>", '</script>'], ['<SCRIPT ID="ID" data-x=">">', '</SCRIPT>'], ['<script\n id = ID\n>', '</script >']] as const) {
    const block = (id: string, value: unknown) => `${open.replace('ID"', `${id}"`).replace(/ID(?=['\n])/, id)}${JSON.stringify(value).replace(/</g, '\\u003c')}${close}`
    const html = page.replace('<p>', () => `${block('orca-response-history', [first])}${block('orca-response', second)}<p>`)
    assertFile(upsertResponse(html, third), 'old page', third, [first, second])
  }
})

test('C4: broken markup never hides a submitted answer', () => {
  const pages = ['', '<p>no body', '<script>init()', '<body><!-- open', '<body>1 <b </body>', '<p title="open></body>', `<body>${openTag('orca-response-history')}`, `<body>${openTag('orca-response')}</body>`]
  for (const html of pages) {
    const out = submitAll(html, first, second, third)
    assert.deepEqual(parseResponse(out), third, html)
    assert.deepEqual(parseHistory(out), [first, second], html)
    assert.ok(html.split('</body>').every((text) => out.includes(text)), html)
  }
})

test('C4: an answer that would close an open comment stays readable', () => {
  const closing: PreviewResponse = { ...second, values: { note: '-->' } }
  const out = submitAll('<body><p>text</p><!-- open</body>', first, closing, third)
  assertFile(out, '<p>text</p><!-- open', third, [first, closing])
})

test('C2: replacement patterns in values are kept as text', () => {
  const dollars: PreviewResponse = { ...first, values: { note: "$& $1 $` $' $$", '<!--': '-->' } }
  assertFile(submitAll(page, dollars, second), 'old page', second, [dollars])
  assert.deepEqual(parseResponse(submitAll(page, second, dollars)), dollars)
})

test('C3: merged history is ordered by time, whichever version held the answer', () => {
  const pending = answer(5)
  const merge = (base: string, outside: string) => {
    const mine = upsertResponse(base, pending)
    const once = mergeResponse(base, outside, mine)
    assert.equal(mergeResponse(base, once, mine), once)
    return parseHistory(once)
  }
  // The outside history holds an older answer than the pending version's.
  assert.deepEqual(merge(submitAll(page, second), submitAll(rewritten, first, second)), [first, second])
  // The outside answer is newer than the pending history.
  assert.deepEqual(merge(submitAll(page, first, second), submitAll(rewritten, third)), [first, second, third])
  assert.deepEqual(merge(submitAll(page, first, third), submitAll(rewritten, second)), [first, second, third])
})

test('C3: an answer whose date does not parse stays after the one before it', () => {
  const undated: PreviewResponse = { ...answer(2), submittedAt: 'yesterday' }
  const base = submitAll(page, third)
  const mine = upsertResponse(base, answer(4))
  const merged = mergeResponse(base, submitAll(rewritten, first, undated), mine)
  assert.deepEqual(parseHistory(merged), [first, undated, third])
  assert.equal(mergeResponse(base, merged, mine), merged)
  assert.deepEqual(parseHistory(mergeResponse(base, submitAll(rewritten, undated, first), mine)), [undated, first, third])
})

const historyTag = openTag('orca-response-history')
const idCount = (html: string, id: string) => html.match(new RegExp(`<script[^>]* id="${id}"`, 'g'))?.length ?? 0

test('C4: damaged history with raw markup, closed or not, leaves one history block and one answer', () => {
  const junk = ['[{bad <script>', '[{bad <SCRIPT>\n<script>', '[{bad <!-- ', '[{bad <!-- <script>', '[{bad <textarea>', '[{bad <style>', '[{bad <p title="', "[{bad <p title='", '[{"a":"open']
  for (const body of junk) {
    for (const close of ['', '</script>', '</script>\n<!-- note --><style>p{}</style>']) {
      const damage = `${historyTag}${body}${close}`
      // Right before the answer, with the page's own comment and text elements after it.
      const html = submitAll(page, first).replace(openTag('orca-response'), () => `${damage}\n${openTag('orca-response')}`)
        .replace('</body>', '<!-- end --><style>b{}</style><textarea title="t">x</textarea></body>')
      const label = JSON.stringify(damage)
      for (const [out, newest, history] of [
        [upsertResponse(html, second), second, [first]],
        [submitAll(html, second, third), third, [first, second]],
        [mergeResponse(html, `${damage}\n${rewritten}`, upsertResponse(html, second)), second, [first]]
      ] as const) {
        assert.deepEqual(parseResponse(out), newest, label)
        assert.deepEqual(parseHistory(out), history, label)
        assert.equal(idCount(out, 'orca-response'), 1, label)
        assert.equal(idCount(out, 'orca-response-history'), 1, label)
      }
      assert.ok(!upsertResponse(html, second).includes('{bad'), label)
    }
  }
})

test('C4: page text that a damaged block runs over is kept, in a script without an id', () => {
  const html = submitAll(page, first).replace('<p>', () => `${historyTag}[{bad <script><p>`)
  const out = upsertResponse(html, second)
  assertFile(out, '<p>old page</p>', second, [first])
  const own = page.replace('<p>', () => `${historyTag}[{bad<p>`).replace('</body>', '<script>init()</script></body>')
  assertFile(submitAll(own, first, second), '<p>old page</p><script>init()</script>', second, [first])
})

test('C4: a sample answer after a damaged history is not taken for the answer', () => {
  const sample = `${openTag('orca-response')}{"action":"no","values":{},"submittedAt":""}</script>`
  for (const decoy of [`<!-- ${sample} -->`, `<textarea>${sample}</textarea>`, `<p title='${sample}'>x</p>`]) {
    const html = submitAll(page, first).replace('<p>', () => `${historyTag}[{bad\n${decoy}<p>`)
    const out = upsertResponse(html, second)
    assert.ok(out.includes(decoy), decoy)
    assert.deepEqual(parseResponse(out), second, decoy)
    assert.deepEqual(parseHistory(out), [first], decoy)
  }
})

test('C2, C4: blocks with valid JSON but no end tag, and repeated blocks, lose no answer', () => {
  const [a, h] = [rawBlock('orca-response', raw(2)), rawBlock('orca-response-history', [raw(1)])]
  const unclosed = (block: string) => block.replace(/<\/script>$/, '\n')
  for (const blocks of [`${unclosed(h)}${a}`, `${unclosed(a)}${h}`, `${h}${historyTag}[{bad</script>${a}`, `${historyTag}[{bad</script>${h}${a}`, `${h}${a}${h}${a}`]) {
    assertFile(upsertResponse(page.replace('<p>', () => `${blocks}<p>`), third), 'old page', third, [raw(1), raw(2)])
  }
})
