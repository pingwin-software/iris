// Package richtext handles the tiny inline markup of a work order's free-text
// fields (opis posla, dorada, napomena, adresa za dostavu): **bold** spans
// inside otherwise plain text. The text prints as typed, so the markers are the
// only formatting; every surface that is not the printout shows the stripped
// text. Twin of apps/web/src/lib/rich-text.ts — keep them in step.
package richtext

import (
	"html"
	"html/template"
	"strings"
)

const marker = "**"

// Segment is a run of text that is either bold or not.
type Segment struct {
	Text string
	Bold bool
}

// Parse splits text into bold and plain runs. A marker without a closing
// partner, and an empty pair, stay in the text as typed.
func Parse(text string) []Segment {
	var segments []Segment
	appendPlain := func(value string) {
		if value == "" {
			return
		}
		if n := len(segments); n > 0 && !segments[n-1].Bold {
			segments[n-1].Text += value
			return
		}
		segments = append(segments, Segment{Text: value})
	}
	rest := text
	for {
		open := strings.Index(rest, marker)
		if open < 0 {
			break
		}
		closing := strings.Index(rest[open+len(marker):], marker)
		if closing < 0 {
			break
		}
		inner := rest[open+len(marker) : open+len(marker)+closing]
		if inner == "" {
			// "****": not a span; keep the first marker and look again.
			appendPlain(rest[:open+len(marker)])
			rest = rest[open+len(marker):]
			continue
		}
		appendPlain(rest[:open])
		segments = append(segments, Segment{Text: inner, Bold: true})
		rest = rest[open+2*len(marker)+closing:]
	}
	appendPlain(rest)
	return segments
}

// Strip returns the text without its bold markers.
func Strip(text string) string {
	if !strings.Contains(text, marker) {
		return text
	}
	var builder strings.Builder
	for _, segment := range Parse(text) {
		builder.WriteString(segment.Text)
	}
	return builder.String()
}

// HTML renders the text escaped, with bold runs in <strong>.
func HTML(text string) template.HTML {
	var builder strings.Builder
	for _, segment := range Parse(text) {
		if segment.Bold {
			builder.WriteString("<strong>")
			builder.WriteString(html.EscapeString(segment.Text))
			builder.WriteString("</strong>")
			continue
		}
		builder.WriteString(html.EscapeString(segment.Text))
	}
	return template.HTML(builder.String())
}

// BalanceLines makes every line of a text that was split after typing carry
// its own complete markers, so a bold span that ran across the split stays
// bold on both sides.
func BalanceLines(lines []string) []string {
	balanced := make([]string, len(lines))
	open := false
	for i, line := range lines {
		odd := strings.Count(line, marker)%2 == 1
		if open {
			line = marker + line
		}
		if open != odd {
			line += marker
			open = true
		} else {
			open = false
		}
		balanced[i] = line
	}
	return balanced
}
