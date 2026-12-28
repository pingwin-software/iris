// The tiny inline markup of a work order's free-text fields (opis posla,
// dorada, napomena, adresa za dostavu): **bold** spans inside otherwise plain
// text. The text prints as typed, so the markers are the only formatting; every
// surface that is not the printout shows the stripped (or rendered) text.
// Twin of iris-api/internal/richtext — keep them in step.

const MARKER = '**'

export interface RichTextSegment {
  text: string
  bold: boolean
}

/**
 * Splits text into bold and plain runs. A marker without a closing partner,
 * and an empty pair, stay in the text as typed.
 */
export function parseRichText(text: string | null | undefined): RichTextSegment[] {
  const segments: RichTextSegment[] = []
  const appendPlain = (value: string): void => {
    if (!value) return
    const last = segments[segments.length - 1]
    if (last && !last.bold) last.text += value
    else segments.push({ text: value, bold: false })
  }
  let rest = text ?? ''
  for (;;) {
    const open = rest.indexOf(MARKER)
    if (open < 0) break
    const close = rest.indexOf(MARKER, open + MARKER.length)
    if (close < 0) break
    const inner = rest.slice(open + MARKER.length, close)
    if (!inner) {
      // "****": not a span; keep the first marker and look again.
      appendPlain(rest.slice(0, open + MARKER.length))
      rest = rest.slice(open + MARKER.length)
      continue
    }
    appendPlain(rest.slice(0, open))
    segments.push({ text: inner, bold: true })
    rest = rest.slice(close + MARKER.length)
  }
  appendPlain(rest)
  return segments
}

/** The text without its bold markers. */
export function stripRichText(text: string | null | undefined): string {
  const value = text ?? ''
  if (!value.includes(MARKER)) return value
  return parseRichText(value)
    .map((segment) => segment.text)
    .join('')
}

/**
 * Makes every line of a text that was split after typing carry its own
 * complete markers, so a bold span that ran across the split stays bold on
 * both sides.
 */
export function balanceRichTextLines(lines: string[]): string[] {
  let open = false
  return lines.map((line) => {
    const odd = (line.split(MARKER).length - 1) % 2 === 1
    let balanced = open ? MARKER + line : line
    if (open !== odd) {
      balanced += MARKER
      open = true
    } else {
      open = false
    }
    return balanced
  })
}

/** Non-blank lines of a free text, trimmed, each with complete markers. */
export function richTextLines(text: string | null | undefined): string[] {
  return balanceRichTextLines(
    (text ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  )
}

/** Joins runs back into markup, keeping spaces at a bold run's edges outside it. */
export function serializeRichText(segments: RichTextSegment[]): string {
  // Bold never spans a line break, so each line stays valid on its own.
  const runs: RichTextSegment[] = []
  for (const segment of segments) {
    const parts = segment.text.split('\n')
    parts.forEach((part, index) => {
      if (index > 0) runs.push({ text: '\n', bold: false })
      if (!part) return
      const last = runs[runs.length - 1]
      if (last && last.bold === segment.bold && last.text !== '\n') last.text += part
      else runs.push({ text: part, bold: segment.bold })
    })
  }
  return runs
    .map((run) => {
      if (!run.bold) return run.text
      const core = run.text.trim()
      if (!core) return run.text
      const lead = run.text.slice(0, run.text.indexOf(core))
      const tail = run.text.slice(lead.length + core.length)
      return `${lead}${MARKER}${core}${MARKER}${tail}`
    })
    .join('')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** The editor's DOM for a stored value: <b> runs and <br> line breaks. */
export function richTextToEditorHtml(text: string | null | undefined): string {
  const value = text ?? ''
  if (!value) return ''
  const html = value
    .split('\n')
    .map((line) =>
      parseRichText(line)
        .map((segment) =>
          segment.bold ? `<b>${escapeHtml(segment.text)}</b>` : escapeHtml(segment.text),
        )
        .join(''),
    )
    .join('<br>')
  // A line break at the very end only shows with a placeholder break after it.
  return value.endsWith('\n') ? `${html}<br>` : html
}

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL'])

function isBoldElement(element: HTMLElement, inherited: boolean): boolean {
  if (element.tagName === 'B' || element.tagName === 'STRONG') return true
  const weight = element.style?.fontWeight
  if (!weight) return inherited
  if (weight === 'bold' || weight === 'bolder') return true
  const numeric = Number(weight)
  return Number.isFinite(numeric) ? numeric >= 600 : false
}

/**
 * Reads the editor's DOM back into markup. Browsers disagree on what Enter and
 * paste leave behind (<br>, <div>, <p>, &nbsp;), so every shape is accepted.
 */
export function editorDomToRichText(root: Node, multiline = true): string {
  const segments: RichTextSegment[] = []
  let text = ''
  let pendingBreak = false
  let lastLeafIsBreak = false
  const push = (value: string, bold: boolean): void => {
    if (!value) return
    if (pendingBreak) {
      if (text && !text.endsWith('\n')) {
        segments.push({ text: '\n', bold: false })
        text += '\n'
      }
      pendingBreak = false
    }
    segments.push({ text: value, bold })
    text += value
  }
  const walk = (node: Node, bold: boolean): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '')
      if (value) {
        push(value, bold)
        lastLeafIsBreak = false
      }
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as HTMLElement
    if (element.tagName === 'BR') {
      push('\n', false)
      lastLeafIsBreak = true
      return
    }
    const block = BLOCK_TAGS.has(element.tagName)
    if (block) pendingBreak = true
    const childBold = isBoldElement(element, bold)
    element.childNodes.forEach((child) => walk(child, childBold))
    if (block) pendingBreak = true
  }
  root.childNodes.forEach((child) => walk(child, false))
  // The browser's placeholder break at the end of the field is not a new line.
  if (lastLeafIsBreak) {
    const last = segments[segments.length - 1]
    if (last?.text === '\n') segments.pop()
  }
  const markup = serializeRichText(segments)
  return multiline ? markup : markup.replace(/\s*\n\s*/g, ' ')
}
