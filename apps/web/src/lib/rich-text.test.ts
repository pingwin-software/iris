// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

import {
  balanceRichTextLines,
  editorDomToRichText,
  parseRichText,
  richTextLines,
  richTextToEditorHtml,
  stripRichText,
} from './rich-text'

function dom(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

describe('parseRichText', () => {
  it('splits bold and plain runs', () => {
    expect(parseRichText('a **b** c')).toEqual([
      { text: 'a ', bold: false },
      { text: 'b', bold: true },
      { text: ' c', bold: false },
    ])
  })

  it('leaves unmatched and empty markers as typed', () => {
    expect(parseRichText('open ** only')).toEqual([{ text: 'open ** only', bold: false }])
    expect(parseRichText('****')).toEqual([{ text: '****', bold: false }])
    expect(parseRichText(null)).toEqual([])
  })
})

describe('stripRichText', () => {
  it('drops the markers and keeps the text', () => {
    expect(stripRichText('Štampa **4/0** hitno')).toBe('Štampa 4/0 hitno')
    expect(stripRichText(undefined)).toBe('')
  })
})

describe('balanceRichTextLines', () => {
  it('keeps a bold span bold on both sides of a split', () => {
    expect(balanceRichTextLines(['a **b', 'c', 'd** e', '**f**'])).toEqual([
      'a **b**',
      '**c**',
      '**d** e',
      '**f**',
    ])
  })

  it('drops blank lines when splitting a free text', () => {
    expect(richTextLines(' prvo \n\n **drugo** ')).toEqual(['prvo', '**drugo**'])
  })
})

describe('editor round trip', () => {
  it('renders bold runs and line breaks for the editor', () => {
    expect(richTextToEditorHtml('a **b** <c>\nd')).toBe('a <b>b</b> &lt;c&gt;<br>d')
    expect(richTextToEditorHtml('a\n')).toBe('a<br><br>')
    expect(richTextToEditorHtml('')).toBe('')
  })

  it('reads the editor DOM back into markup', () => {
    expect(editorDomToRichText(dom('a <b>b</b> c'))).toBe('a **b** c')
    expect(editorDomToRichText(dom('a <strong>b </strong>c'))).toBe('a **b** c')
    expect(editorDomToRichText(dom('<span style="font-weight: 700">x</span>y'))).toBe('**x**y')
    expect(editorDomToRichText(dom('a&nbsp;b'))).toBe('a b')
  })

  it('accepts every line-break shape a browser leaves behind', () => {
    expect(editorDomToRichText(dom('a<br>b'))).toBe('a\nb')
    expect(editorDomToRichText(dom('a<div>b</div><div><br></div><div>c</div>'))).toBe('a\nb\n\nc')
    expect(editorDomToRichText(dom('<p>a</p><p>b</p>'))).toBe('a\nb')
    // The placeholder break at the end is not a line of its own.
    expect(editorDomToRichText(dom('a<br>'))).toBe('a')
    expect(editorDomToRichText(dom('a<br><br>'))).toBe('a\n')
    expect(editorDomToRichText(dom('<br>'))).toBe('')
  })

  it('never lets bold run across a line break', () => {
    expect(editorDomToRichText(dom('<b>a<br>b</b>'))).toBe('**a**\n**b**')
  })

  it('keeps a single-line field on one line', () => {
    expect(editorDomToRichText(dom('a<div>b</div>'), false)).toBe('a b')
  })

  it('survives a round trip', () => {
    for (const value of ['plain', 'a **b** c', '**x**\ny **z**', 'Hitno: **4/4** mat']) {
      expect(editorDomToRichText(dom(richTextToEditorHtml(value)))).toBe(value)
    }
  })
})
