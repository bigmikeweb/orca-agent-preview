// The file format agents and the editor share: plain HTML plus two optional blocks,
// <script type="application/json" id="orca-response">{...}</script> with the newest answer and
// <script type="application/json" id="orca-response-history">[...]</script> with the answers it
// replaced, oldest first. Pure; used by the editor, the worker and their tests.

export type FieldValue = string | string[]

export type PreviewResponse = {
  /** The submit button's name (or value), or what the page passed to orcaPreview.submit. */
  action: string
  values: Record<string, FieldValue>
  /** ISO 8601. */
  submittedAt: string
}

type BlockId = 'orca-response' | 'orca-response-history'

const isBlockId = (id: string | undefined): id is BlockId =>
  id === 'orca-response' || id === 'orca-response-history'

/** Undefined when the text is not JSON. */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Runs a sticky or global pattern from `at`. */
const matchFrom = (pattern: RegExp, text: string, at: number): RegExpExecArray | null => {
  pattern.lastIndex = at
  return pattern.exec(text)
}

const MARKUP = /<!--|<\/?[a-z][^\s/>]*/gi
const ATTRIBUTE = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y
const TAG_END = /[\s/]*>/y
/** Elements whose content is text up to their end tag, so markup in it means nothing. */
const RAW_TEXT = /^<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)$/i

/** Reads a tag's attributes from `at`, just after its name. Null when the tag never ends. */
const readTag = (html: string, at: number): { id: string | undefined; end: number } | null => {
  let id: string | undefined
  for (let pos = at; ; ) {
    const end = matchFrom(TAG_END, html, pos)
    if (end) return { id, end: pos + end[0].length }
    const attribute = matchFrom(ATTRIBUTE, html, pos)
    if (!attribute) return null
    const [text, name, double, single, bare] = attribute
    if (name?.toLowerCase() === 'id') id ??= (double ?? single ?? bare)?.toLowerCase()
    pos += text.length
  }
}

type Block = {
  kind: 'block'
  id: BlockId
  start: number
  end: number
  /** Its JSON, undefined when damaged. */
  value: unknown
  /** What a damaged block without its own end tag runs over. It may be page text, so it is kept. */
  swallowed: string | null
}
type Part = Block | { kind: 'body-end'; start: number }

const SCRIPT_END = /<\/script(?=[\s/>])[^>]*>/gi
/** Damaged JSON and nothing else, apart from opening tags without content and an unfinished tag. */
const ONLY_JUNK = /^[^<]*(?:<(?:!--|(?:script|style|textarea)\b[^<>]*>)\s*)*(?:<[a-z][^<>]*)?$/i

/** What shows a block as an example: a comment, or an element that holds plain text. */
const EXAMPLE_HOLDERS = [
  ['<!--', '-->'],
  ...['style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'].map((name) => [
    `<${name}(?=[\\s/>])`,
    `</${name}(?=[\\s/>])[^>]*>`
  ])
].map(([open, close]) => `(${open})|(${close})`)

/**
 * Where the comment, text element or attribute around html[start, end) ends, null when there is
 * none. One that opens again before it closes is broken markup, not a holder.
 */
const exampleEnd = (html: string, from: number, start: number, end: number): number | null => {
  const before = html.slice(from, start)
  for (const holder of EXAMPLE_HOLDERS) {
    const pattern = new RegExp(holder, 'gi')
    if (!Array.from(before.matchAll(pattern)).at(-1)?.[1]) continue
    const next = matchFrom(pattern, html, end)
    if (next?.[2]) return next.index + next[0].length
  }
  const quote = /<[a-z][^<>]*=\s*(["'])[^"'<>]*$/i.exec(before)?.[1]
  const rest = quote ? matchFrom(new RegExp(`[^<>${quote}]*${quote}`, 'y'), html, end) : null
  return rest && end + rest[0].length
}

/** The first of our tags in html[from, to) whose text up to `to` is valid JSON. */
const findNested = (html: string, from: number, to: number): number | null => {
  for (const { index } of html.slice(from, to).matchAll(/<script(?=[\s/>])/gi)) {
    const tag = readTag(html, from + index + '<script'.length)
    if (tag && tag.end <= to && isBlockId(tag.id) && parseJson(html.slice(tag.end, to)) !== undefined) return from + index
  }
  return null
}

/** Reads our block whose opening tag is html[start, at), and where to go on after it. */
const readBlock = (html: string, id: BlockId, start: number, at: number): { block: Block; next: number } => {
  const close = matchFrom(SCRIPT_END, html, at)
  const textEnd = close?.index ?? html.length
  const end = close ? close.index + close[0].length : html.length
  const whole = close ? parseJson(html.slice(at, textEnd)) : undefined
  // Damaged. When a complete block of ours follows before the end tag, this one has none of its own.
  const nested = whole === undefined && close ? findNested(html, at, textEnd) : null
  const example = nested === null ? null : exampleEnd(html, at, nested, end)
  const follower = example === null ? nested : null
  const text = html.slice(at, follower ?? textEnd)
  const value = follower === null ? whole : parseJson(text)
  const ownEnd = close !== null && follower === null && !/<script\b/i.test(text)
  const swallowed = value !== undefined || ownEnd || ONLY_JUNK.test(text) ? null : text
  return { block: { kind: 'block', id, start, end: follower ?? end, value, swallowed }, next: example ?? follower ?? end }
}

/**
 * Our blocks and each </body>, in order, reading the page as a browser does: text in comments,
 * attributes and other scripts is never taken for a tag.
 */
function* walk(html: string): Generator<Part> {
  for (let at = 0; ; ) {
    const markup = matchFrom(MARKUP, html, at)
    if (!markup) return
    const start = markup.index
    const name = markup[0].toLowerCase()
    at = start + name.length
    if (name === '<!--') {
      const close = html.indexOf('-->', start + 2)
      if (close !== -1) at = close + 3
      continue
    }
    const tag = readTag(html, at)
    if (!tag) continue
    at = tag.end
    if (name === '</body') yield { kind: 'body-end', start }
    const element = RAW_TEXT.exec(name)?.[1]
    if (!element) continue
    if (element === 'script' && isBlockId(tag.id)) {
      const { block, next } = readBlock(html, tag.id, start, at)
      yield block
      at = next
      continue
    }
    const close = matchFrom(new RegExp(`</${element}(?=[\\s/>])[^>]*>`, 'gi'), html, at)
    if (close) at = close.index + close[0].length
    else if (element === 'script') return
  }
}

const findBlocks = (html: string, id: BlockId): Block[] =>
  Array.from(walk(html)).filter((part): part is Block => part.kind === 'block' && part.id === id)

/** The JSON of each block that is not damaged. */
const readValues = (html: string, id: BlockId): unknown[] =>
  findBlocks(html, id).map((block) => block.value).filter((value) => value !== undefined)

const isFieldValue = (v: unknown): v is FieldValue =>
  typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string'))

const toResponse = (r: unknown): PreviewResponse | null => {
  if (typeof r !== 'object' || r === null) return null
  const { action, values, submittedAt } = r as Record<string, unknown>
  if (typeof action !== 'string' || typeof submittedAt !== 'string') return null
  if (typeof values !== 'object' || values === null) return null
  const entries = Object.entries(values).filter(([, v]) => isFieldValue(v))
  return { action, submittedAt, values: Object.fromEntries(entries) as Record<string, FieldValue> }
}

const toHistory = (value: unknown): PreviewResponse[] =>
  Array.isArray(value) ? value.map(toResponse).filter((r) => r !== null) : []

export const parseResponse = (html: string): PreviewResponse | null =>
  toResponse(readValues(html, 'orca-response')[0])

/** The replaced answers, oldest first. Empty when the block is missing or damaged; skips bad entries. */
export const parseHistory = (html: string): PreviewResponse[] =>
  toHistory(readValues(html, 'orca-response-history')[0])

/** Every answer in the file, the current one last, also when a block is there more than once. */
const allAnswers = (html: string): PreviewResponse[] => [
  ...readValues(html, 'orca-response-history').flatMap(toHistory),
  ...readValues(html, 'orca-response').map(toResponse).filter((r) => r !== null).reverse()
]

/** JSON safe inside a <script>: no `</script>` or `<!--` can close or confuse the block. */
const scriptSafeJson = (value: unknown): string =>
  JSON.stringify(value, null, 1).replace(/</g, '\\u003c')

/** Equal for the same submit, whatever the key order an agent copied it with. */
const answerKey = ({ action, submittedAt, values }: PreviewResponse): string =>
  JSON.stringify([action, submittedAt, Object.keys(values).sort().map((k) => [k, values[k]])])

const toBlock = (id: BlockId, value: unknown): string =>
  `<script type="application/json" id="${id}">\n${scriptSafeJson(value)}\n</script>`

/**
 * Puts `block` where the first block with this id is and removes the others. Page text that a
 * damaged one ran over stays in a script without an id, so it is as hidden as it was.
 */
const replaceBlocks = (html: string, blocks: readonly Block[], block: string): string => {
  const pieces = blocks.map(({ start, swallowed }, i) => [
    html.slice(blocks[i - 1]?.end ?? 0, start),
    i === 0 ? block : '',
    swallowed === null ? '' : `\n<script type="application/json">${swallowed}</script>`
  ])
  return [...pieces.flat(), html.slice(blocks.at(-1)?.end ?? 0)].join('')
}

const removeBlocks = (html: string, id: BlockId): string => replaceBlocks(html, findBlocks(html, id), '')

/** Replaces a block, or adds it before </body> (or at the end). */
const upsertBlock = (html: string, id: BlockId, value: unknown): string => {
  const block = toBlock(id, value)
  const old = findBlocks(html, id)
  if (old.length > 0) return replaceBlocks(html, old, block)
  const at = Array.from(walk(html)).find((part) => part.kind === 'body-end')?.start
  return at === undefined
    ? `${html.replace(/\s*$/, '')}\n${block}\n`
    : `${html.slice(0, at)}${block}\n${html.slice(at)}`
}

/**
 * Writes both blocks: `earlier` without repeats or `response` itself, and `response` as the newest.
 * Where broken markup would hide a block (say, a comment or script without its end), both go to
 * the top of the file, so a submit is always readable.
 */
const writeAnswers = (
  html: string,
  earlier: readonly PreviewResponse[],
  response: PreviewResponse
): string => {
  const byKey = new Map(earlier.map((r) => [answerKey(r), r]))
  byKey.delete(answerKey(response))
  const history = [...byKey.values()]
  const withHistory =
    history.length > 0 || findBlocks(html, 'orca-response-history').length > 0
      ? upsertBlock(html, 'orca-response-history', history)
      : html
  const written = upsertBlock(withHistory, 'orca-response', response)
  const found = [...parseHistory(written), parseResponse(written)].map((r) => r && answerKey(r))
  const readable = JSON.stringify(found) === JSON.stringify([...history, response].map(answerKey))
  return readable
    ? written
    : [
        toBlock('orca-response', response),
        toBlock('orca-response-history', history),
        removeBlocks(removeBlocks(html, 'orca-response-history'), 'orca-response')
      ].join('\n')
}

/** Makes `response` the file's answer and moves the one it replaces to the end of the history. */
export const upsertResponse = (html: string, response: PreviewResponse): string =>
  writeAnswers(html, allAnswers(html), response)

type Dated = { response: PreviewResponse; time: number }

/** A date that does not parse counts as the one before it, so its answer stays where it was. */
const withTimes = (responses: readonly PreviewResponse[]): Dated[] =>
  responses.reduce<Dated[]>((dated, response) => {
    const time = Date.parse(response.submittedAt)
    return [...dated, { response, time: Number.isNaN(time) ? (dated.at(-1)?.time ?? -Infinity) : time }]
  }, [])

/** Oldest first; the sort is stable, so ties keep their order. */
const byTime = (a: Dated, b: Dated): number => (a.time === b.time ? 0 : a.time < b.time ? -1 : 1)

/**
 * The editor session's merge. An outside write (the agent) wins; a response we were still sending
 * is re-applied on top, with the answers it replaced even when the agent's page dropped them.
 */
export const mergeResponse = (base: string, outside: string, mine: string): string => {
  const pending = mine === base ? null : parseResponse(mine)
  if (!pending) return outside
  const earlier = [
    ...withTimes(parseHistory(mine)),
    ...withTimes(allAnswers(outside))
  ]
  return writeAnswers(outside, earlier.sort(byTime).map((d) => d.response), pending)
}

export function parseTitle(html: string): string | null {
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim()
  return t ? t.replace(/\s+/g, ' ') : null
}
