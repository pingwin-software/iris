import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The grid sheet is drawn twice: by the web app (preview and the order page)
// and by the API's PDF template. Both carry the same CSS between the two
// markers, so a rule changed on one side only fails here.
function gridSection(relativePath: string): string[] {
  const text = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
  const start = text.indexOf('/* print-grid:start */')
  const end = text.indexOf('/* print-grid:end */')
  expect(start, `${relativePath} start marker`).toBeGreaterThan(-1)
  expect(end, `${relativePath} end marker`).toBeGreaterThan(start)
  return text
    .slice(start, end)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

describe('print sheet CSS', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../assets/main.css', import.meta.url)),
    'utf8',
  )

  // The layout editor shows the sheet on screen, so its rules cannot live
  // inside `@media print`: only the page-level print rules do.
  it('keeps the sheet rules outside any at-rule block', () => {
    const before = css
      .slice(0, css.indexOf('/* print-grid:start */'))
      .replace(/\/\*[\s\S]*?\*\//g, '')
    const depth = (before.match(/{/g) ?? []).length - (before.match(/}/g) ?? []).length
    expect(depth).toBe(0)
  })

  it('hides the sheet on screen unless asked to show it', () => {
    expect(css).toMatch(/\n\.work-order-print-sheet \{\n {2}display: none;/)
    expect(css).toMatch(/\n\.work-order-print-sheet-screen \{\n {2}display: flex;/)
    expect(css).toMatch(/@media print \{[\s\S]*?\.work-order-print-sheet \{\n {4}display: flex !important;/)
  })
})

describe('print grid CSS', () => {
  it('is the same in the web stylesheet and the PDF template', () => {
    const web = gridSection('../assets/main.css')
    const pdf = gridSection('../../../../iris-api/internal/reports/work_order_pdf.go')
    expect(web.length).toBeGreaterThan(20)
    expect(web).toEqual(pdf)
  })
})
