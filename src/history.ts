// The "History (N)" list in the editor's bar, as HTML. The bar sits outside the sandboxed iframe
// and everything here comes from the file, so every piece of text is escaped. Pure; no DOM.
import type { FieldValue, PreviewResponse } from './response'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Safe as element text and inside a quoted attribute. */
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? '')

/** Local time by default. The file can hold any string, so a date that does not parse is "Unknown time". */
export const formatTime = (submittedAt: string, locale?: string, timeZone?: string): string => {
  const date = new Date(submittedAt)
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString(locale, { timeZone })
}

const fieldHtml = ([name, value]: [string, FieldValue]): string =>
  `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(Array.isArray(value) ? value.join(', ') : value)}</dd>`

/** Takes the answers oldest first, as the file holds them, and lists them newest first. Empty without answers. */
export const historyHtml = (
  answers: readonly PreviewResponse[],
  format: (submittedAt: string) => string = (submittedAt) => formatTime(submittedAt)
): string => {
  if (answers.length === 0) return ''
  const items = [...answers].reverse().map(({ action, submittedAt, values }) => {
    const fields = Object.entries(values).map(fieldHtml).join('')
    return (
      `<li><b>${escapeHtml(action)}</b> · <span title="${escapeHtml(submittedAt)}">${escapeHtml(format(submittedAt))}</span>` +
      `${fields && `<dl>${fields}</dl>`}</li>`
    )
  })
  return `<details><summary>History (${answers.length})</summary><ol>${items.join('')}</ol></details>`
}
