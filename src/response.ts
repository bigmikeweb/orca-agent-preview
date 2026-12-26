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

type Part =
  /** One of our blocks; `value` is its JSON, undefined when damaged. */
  | { kind: 'block'; id: BlockId; start: number; end: number; value: unknown }
  /** One of our blocks without its end tag. Replacing it would delete the page text it runs over. */
  | { kind: 'unclosed'; id: BlockId; start: number }
  | { kind: 'body-end'; start: number }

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
    const close = matchFrom(new RegExp(`</${element}(?=[\\s/>])[^>]*>`, 'gi'), html, at)
    if (element === 'script' && isBlockId(tag.id)) {
      const body = html.slice(at, close?.index)
      const value = parseJson(body)
      if (!close || (value === undefined && /<script\b/i.test(body))) {
        yield { kind: 'unclosed', id: tag.id, start }
        continue
      }
      yield { kind: 'block', id: tag.id, start, end: close.index + close[0].length, value }
    }
    if (close) at = close.index + close[0].length
    else if (element === 'script') return
  }
}

const findPart = <K extends Part['kind']>(html: string, kind: K, id?: BlockId): Extract<Part, { kind: K }> | null => {
  for (const part of walk(html)) {
    if (part.kind === kind && (part.kind === 'body-end' || part.id === id)) return part as Extract<Part, { kind: K }>
  }
  return null
}

const findBlock = (html: string, id: BlockId) => findPart(html, 'block', id)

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

export const parseResponse = (html: string): PreviewResponse | null => toResponse(findBlock(html, 'orca-response')?.value)

/** The replaced answers, oldest first. Empty when the block is missing or damaged; skips bad entries. */
export function parseHistory(html: string): PreviewResponse[] {
  const list = findBlock(html, 'orca-response-history')?.value
  return Array.isArray(list) ? list.map(toResponse).filter((r) => r !== null) : []
}

/** JSON safe inside a <script>: no `</script>` or `<!--` can close or confuse the block. */
const scriptSafeJson = (value: unknown): string =>
  JSON.stringify(value, null, 1).replace(/</g, '\\u003c')

/** Equal for the same submit, whatever the key order an agent copied it with. */
const answerKey = ({ action, submittedAt, values }: PreviewResponse): string =>
  JSON.stringify([action, submittedAt, Object.keys(values).sort().map((k) => [k, values[k]])])

const toBlock = (id: BlockId, value: unknown): string =>
  `<script type="application/json" id="${id}">\n${scriptSafeJson(value)}\n</script>`

const removeBlock = (html: string, id: BlockId): string => {
  const old = findBlock(html, id)
  return old ? `${html.slice(0, old.start)}${html.slice(old.end)}` : html
}

/**
 * Replaces a block, or adds it before </body> (or at the end). One whose end tag is missing stays,
 * and the new block goes before it, so that readers find the new one first.
 */
const upsertBlock = (html: string, id: BlockId, value: unknown): string => {
  const block = toBlock(id, value)
  const old = findBlock(html, id)
  if (old) return `${html.slice(0, old.start)}${block}${html.slice(old.end)}`
  const at = (findPart(html, 'unclosed', id) ?? findPart(html, 'body-end'))?.start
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
  earlier: readonly (PreviewResponse | null)[],
  response: PreviewResponse
): string => {
  const byKey = new Map(earlier.filter((r) => r !== null).map((r) => [answerKey(r), r]))
  byKey.delete(answerKey(response))
  const history = [...byKey.values()]
  const withHistory =
    history.length > 0 || findBlock(html, 'orca-response-history')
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
        removeBlock(removeBlock(html, 'orca-response-history'), 'orca-response')
      ].join('\n')
}

/** Makes `response` the file's answer and moves the one it replaces to the end of the history. */
export const upsertResponse = (html: string, response: PreviewResponse): string =>
  writeAnswers(html, [...parseHistory(html), parseResponse(html)], response)

type Dated = { response: PreviewResponse; time: number }

/** A date that does not parse counts as the one before it, so its answer stays where it was. */
const withTimes = (responses: readonly (PreviewResponse | null)[]): Dated[] =>
  responses
    .filter((r) => r !== null)
    .reduce<Dated[]>((dated, response) => {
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
    ...withTimes([...parseHistory(outside), parseResponse(outside)])
  ]
  return writeAnswers(outside, earlier.sort(byTime).map((d) => d.response), pending)
}

export function parseTitle(html: string): string | null {
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim()
  return t ? t.replace(/\s+/g, ' ') : null
}
