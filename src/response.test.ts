import { assert, test } from 'orca/testing'
import { parseResponse, parseTitle, upsertResponse, type PreviewResponse } from './response'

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
  assert.equal(twice.match(/orca-response/g)?.length, 1)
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
