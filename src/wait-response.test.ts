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

test('C7: wait-response.sh prints only the newest answer from a file with history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-preview-'))
  try {
    const [first, second, third] = [answer('first', 1), answer('second', 2), answer('third', 3)]
    const before = [first, second].reduce(upsertResponse, '<body><form></form></body>')
    const resubmitted = upsertResponse(before, third)
    // A merge into a page without blocks puts the history first.
    const merged = mergeResponse(before, '<body><p>new</p></body>', resubmitted)
    assert.ok(resubmitted.indexOf('"orca-response"') < resubmitted.indexOf('"orca-response-history"'))
    assert.ok(merged.indexOf('"orca-response-history"') < merged.indexOf('"orca-response"'))

    // Page parts that only look like the answer.
    const open = '<script type="application/json" id="orca-response">'
    const own = [
      '<script data-id="orca-response">init()</script>\n',
      `<script title=' id="orca-response"'>init()</script>\n`,
      `<!-- ${open}\n{\n "action": "old"\n}\n</script> -->\n`,
      `<SCRIPT>const e = \`${open}\n{\n}\`</SCRIPT>\n`,
      '<script>const e = "<!--"</script>\n',
      '<style>p::before{content:"<!--"}</style>\n',
      '<script type="application/json" id="orca-response-history">[{bad\n'
    ]
    const end = '<!-- end -->\n'
    const cases = [
      [before, resubmitted],
      [before, merged],
      ...own.map((part) => [part + before + end, upsertResponse(part + before + end, third)] as const)
    ] as const

    const file = join(root, 'a.agent.html')
    const next = join(root, 'next.html')
    const bin = join(root, 'bin')
    // The script sleeps between reads: this `sleep` makes the submit land exactly then.
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'sleep'), `#!/bin/sh\ncp '${next}' '${file}'\n`, { mode: 0o755 })

    for (const [before, after] of cases) {
      assert.deepEqual(parseHistory(after), [first, second])
      await writeFile(file, before)
      await writeFile(next, after)
      assert.deepEqual(JSON.parse(await run(bin, file)), third)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
