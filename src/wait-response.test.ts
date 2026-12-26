// Runs skills/agent-preview/wait-response.sh on a file whose answers have history.
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { mergeResponse, parseHistory, upsertResponse, type PreviewResponse } from './response'

const script = fileURLToPath(new URL('../skills/agent-preview/wait-response.sh', import.meta.url))

const answer = (action: string, minute: number): PreviewResponse => ({
  action,
  values: { note: `<script id="orca-response">${action}</script>` },
  submittedAt: `2026-12-14T22:4${minute}:00.000Z`
})

/** Runs the script with `bin` first on PATH. */
const run = (bin: string, file: string): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile('sh', ['-c', 'PATH="$1:$PATH" exec sh "$2" "$3" 10', 'sh', bin, script, file], (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    )
  )

type Case = { name: string; before: string; after: string; newest: PreviewResponse }

/** Runs the script on each `before` file, which turns into `after` while it waits. */
const checkWait = async (cases: readonly Case[]) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-preview-'))
  try {
    const file = join(root, 'a.agent.html')
    const next = join(root, 'next.html')
    const bin = join(root, 'bin')
    // The script sleeps between reads: this `sleep` makes the submit land exactly then.
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'sleep'), `#!/bin/sh\ncp '${next}' '${file}'\n`, { mode: 0o755 })
    for (const { name, before, after, newest } of cases) {
      await writeFile(file, before)
      await writeFile(next, after)
      const printed = await run(bin, file).catch((error: unknown) => assert.fail(`${name}: ${String(error)}`))
      assert.deepEqual(JSON.parse(printed), newest, name)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const [first, second, third] = [answer('first', 1), answer('second', 2), answer('third', 3)]
const answered = [first, second].reduce(upsertResponse, '<body><form></form></body>')
const open = '<script type="application/json" id="orca-response">'

/** The same file before and after the third submit. */
const resubmit = (part: string): Case => {
  const before = `${part}${answered}<!-- end -->\n`
  return { name: part, before, after: upsertResponse(before, third), newest: third }
}

test('C7: wait-response.sh prints only the newest answer from a file with history', async () => {
  const resubmitted = upsertResponse(answered, third)
  // A merge into a page without blocks puts the history first.
  const merged = mergeResponse(answered, '<body><p>new</p></body>', resubmitted)
  assert.ok(resubmitted.indexOf('"orca-response"') < resubmitted.indexOf('"orca-response-history"'))
  assert.ok(merged.indexOf('"orca-response-history"') < merged.indexOf('"orca-response"'))
  const cases = [
    { name: 'resubmitted', before: answered, after: resubmitted, newest: third },
    { name: 'merged', before: answered, after: merged, newest: third },
    // Page parts that only look like the answer.
    ...[
      '<script data-id="orca-response">init()</script>\n',
      `<script title=' id="orca-response"'>init()</script>\n`,
      `<!-- ${open}\n{\n "action": "old"\n}\n</script> -->\n`,
      `<SCRIPT>const e = \`${open}\n{\n}\`</SCRIPT>\n`,
      '<script>const e = "<!--"</script>\n',
      '<style>p::before{content:"<!--"}</style>\n',
      '<script type="application/json" id="orca-response-history">[{bad\n',
      '<script type="application/json" id="orca-response-history">[{bad <script></script>\n',
      '<script type="application/json" id="orca-response-history">[{bad <script>\n'
    ].map(resubmit)
  ]
  for (const { name, after } of cases) assert.deepEqual(parseHistory(after), [first, second], name)
  await checkWait(cases)
})

test('C7: wait-response.sh skips a complete sample answer in the page', async () => {
  const sample = answer('sample', 0)
  const json = (indent?: number) => JSON.stringify(sample, null, indent).replace(/</g, '\\u003c')
  const samples = [`${open}\n${json(1)}\n</script>`, `${open}\n${json()}\n</script>`, `${open}${json()}</script>`]
  const bare = (text: string) => text.replaceAll('"orca-response"', 'orca-response').replaceAll('"application/json"', 'application/json').replace(/\{[^]*\}/, '{}')
  const escaped = (text: string) => text.replace(/</g, '&lt;')
  await checkWait(
    samples.flatMap((text) => [
      `<div data-example='${text}'></div>\n`,
      `<div class=a data-example = '\n${text}\n' hidden>x > y</div>\n`,
      `<div data-example="${bare(text)}"></div>\n`,
      `<div data-example="${text.replace(/"/g, '&quot;')}"></div>\n`,
      `<!-- ${text} -->\n`,
      `<script type="text/plain">${text.replace('</script>', '<\\/script>')}</script>\n`,
      `<textarea>${text}</textarea>\n`,
      `<pre>${escaped(text)}</pre>\n`,
      // The browser sees a real block here, so a resubmit replaces it.
      `<pre>${text}</pre>\n`,
      // A stray quote is no attribute that hides the rest of the page.
      `<p title='open>${escaped(text)}</p>\n`
    ]).map(resubmit)
  )
})

test('C7: wait-response.sh accepts a one-line and a multi-line answer, with and without history', async () => {
  const history = answered.slice(answered.indexOf('<script type="application/json" id="orca-response-history">'), answered.indexOf('</body>'))
  const values = { note: 'a "b" \\ \n\u00e9 [{', list: ['x', 'y'], none: [] as string[] }
  const newest: PreviewResponse = { ...third, values }
  const line = JSON.stringify(newest)
  const bodies = [`\n${line}\n`, line, ` ${line} `, `\r\n${line}\r\n`, `\n${JSON.stringify(newest, null, 1)}\n`, `\n${JSON.stringify(newest, null, 2)}\n`]
  await checkWait(
    bodies.flatMap((body) =>
      [['', ''], [history, ''], ['', history]].flatMap(([above, below]) =>
        [open, `<script id='orca-response' type="application/json">`].map((tag) => {
          const before = `<body><p>x</p>${above}${below}</body>`
          return { name: `${tag}${body}`, before, after: `<body><p>x</p>${above}${tag}${body}</script>${below}</body>`, newest }
        })
      )
    )
  )
})
