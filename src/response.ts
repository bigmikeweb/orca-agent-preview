// The file format agents and the editor share: plain HTML plus one optional response block,
// <script type="application/json" id="orca-response">{...}</script>. Pure; used by the editor,
// the worker and their tests.

export type FieldValue = string | string[]

export type PreviewResponse = {
  /** The submit button's name (or value), or what the page passed to orcaPreview.submit. */
  action: string
  values: Record<string, FieldValue>
  /** ISO 8601. */
  submittedAt: string
}

const BLOCK = /<script\b[^>]*\bid\s*=\s*["']orca-response["'][^>]*>([\s\S]*?)<\/script>/i

const isFieldValue = (v: unknown): v is FieldValue =>
  typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string'))

export function parseResponse(html: string): PreviewResponse | null {
  const body = BLOCK.exec(html)?.[1]
  if (body === undefined) return null
  try {
    const r: unknown = JSON.parse(body)
    if (typeof r !== 'object' || r === null) return null
    const { action, values, submittedAt } = r as Record<string, unknown>
    if (typeof action !== 'string' || typeof submittedAt !== 'string') return null
    if (typeof values !== 'object' || values === null) return null
    const entries = Object.entries(values).filter(([, v]) => isFieldValue(v))
    return { action, submittedAt, values: Object.fromEntries(entries) as Record<string, FieldValue> }
  } catch {
    return null
  }
}

/** JSON safe inside a <script>: no `</script>` or `<!--` can close or confuse the block. */
const scriptSafeJson = (value: unknown): string =>
  JSON.stringify(value, null, 1).replace(/</g, '\\u003c')

/** Replaces the response block, or adds one before </body> (or at the end). */
export function upsertResponse(html: string, response: PreviewResponse): string {
  const block = `<script type="application/json" id="orca-response">\n${scriptSafeJson(response)}\n</script>`
  if (BLOCK.test(html)) return html.replace(BLOCK, () => block)
  const close = html.search(/<\/body\s*>/i)
  return close === -1
    ? `${html.replace(/\s*$/, '')}\n${block}\n`
    : `${html.slice(0, close)}${block}\n${html.slice(close)}`
}

export function parseTitle(html: string): string | null {
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim()
  return t ? t.replace(/\s+/g, ' ') : null
}
