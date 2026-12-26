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

/** A body never runs into another <script>, so a block missing its end tag cannot swallow the next. */
const blockPattern = (id: BlockId): RegExp =>
  new RegExp(`<script\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>((?:(?!<script\\b)[\\s\\S])*?)</script>`, 'i')

const RESPONSE = blockPattern('orca-response')
const HISTORY = blockPattern('orca-response-history')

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

/** The JSON in a block; undefined when the block is missing or damaged. */
const readBlock = (html: string, pattern: RegExp): unknown => {
  const body = pattern.exec(html)?.[1]
  if (body === undefined) return undefined
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

export const parseResponse = (html: string): PreviewResponse | null => toResponse(readBlock(html, RESPONSE))

/** The replaced answers, oldest first. Empty when the block is missing or damaged; skips bad entries. */
export function parseHistory(html: string): PreviewResponse[] {
  const list = readBlock(html, HISTORY)
  return Array.isArray(list) ? list.map(toResponse).filter((r) => r !== null) : []
}

/** JSON safe inside a <script>: no `</script>` or `<!--` can close or confuse the block. */
const scriptSafeJson = (value: unknown): string =>
  JSON.stringify(value, null, 1).replace(/</g, '\\u003c')

/** Equal for the same submit, whatever the key order an agent copied it with. */
const answerKey = ({ action, submittedAt, values }: PreviewResponse): string =>
  JSON.stringify([action, submittedAt, Object.keys(values).sort().map((k) => [k, values[k]])])

/** Replaces a block, or adds it before </body> (or at the end). */
const upsertBlock = (html: string, id: BlockId, pattern: RegExp, value: unknown): string => {
  const block = `<script type="application/json" id="${id}">\n${scriptSafeJson(value)}\n</script>`
  if (pattern.test(html)) return html.replace(pattern, () => block)
  const close = html.search(/<\/body\s*>/i)
  return close === -1
    ? `${html.replace(/\s*$/, '')}\n${block}\n`
    : `${html.slice(0, close)}${block}\n${html.slice(close)}`
}

/** Writes both blocks: `earlier` without repeats or `response` itself, and `response` as the newest. */
const writeAnswers = (
  html: string,
  earlier: readonly (PreviewResponse | null)[],
  response: PreviewResponse
): string => {
  const byKey = new Map(earlier.filter((r) => r !== null).map((r) => [answerKey(r), r]))
  byKey.delete(answerKey(response))
  const history = [...byKey.values()]
  const withHistory =
    history.length > 0 || HISTORY.test(html)
      ? upsertBlock(html, 'orca-response-history', HISTORY, history)
      : html
  return upsertBlock(withHistory, 'orca-response', RESPONSE, response)
}

/** Makes `response` the file's answer and moves the one it replaces to the end of the history. */
export const upsertResponse = (html: string, response: PreviewResponse): string =>
  writeAnswers(html, [...parseHistory(html), parseResponse(html)], response)

/**
 * The editor session's merge. An outside write (the agent) wins; a response we were still sending
 * is re-applied on top, with the answers it replaced even when the agent's page dropped them.
 */
export const mergeResponse = (base: string, outside: string, mine: string): string => {
  const pending = mine === base ? null : parseResponse(mine)
  return pending
    ? writeAnswers(outside, [...parseHistory(mine), ...parseHistory(outside), parseResponse(outside)], pending)
    : outside
}

export function parseTitle(html: string): string | null {
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim()
  return t ? t.replace(/\s+/g, ' ') : null
}
