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

describe('print grid CSS', () => {
  it('is the same in the web stylesheet and the PDF template', () => {
    const web = gridSection('../assets/main.css')
    const pdf = gridSection('../../../../iris-api/internal/reports/work_order_pdf.go')
    expect(web.length).toBeGreaterThan(20)
    expect(web).toEqual(pdf)
  })
})
