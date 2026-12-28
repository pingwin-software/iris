package richtext

import (
	"reflect"
	"testing"
)

func TestParse(t *testing.T) {
	cases := []struct {
		in   string
		want []Segment
	}{
		{"", nil},
		{"plain", []Segment{{Text: "plain"}}},
		{"a **b** c", []Segment{{Text: "a "}, {Text: "b", Bold: true}, {Text: " c"}}},
		{"**all**", []Segment{{Text: "all", Bold: true}}},
		{"open ** only", []Segment{{Text: "open ** only"}}},
		{"**a** and **b**", []Segment{{Text: "a", Bold: true}, {Text: " and "}, {Text: "b", Bold: true}}},
		{"****", []Segment{{Text: "****"}}},
	}
	for _, c := range cases {
		if got := Parse(c.in); !reflect.DeepEqual(got, c.want) {
			t.Errorf("Parse(%q) = %#v, want %#v", c.in, got, c.want)
		}
	}
}

func TestStripAndHTML(t *testing.T) {
	if got := Strip("Štampa **4/0** <b>"); got != "Štampa 4/0 <b>" {
		t.Errorf("Strip = %q", got)
	}
	if got := string(HTML("Štampa **4/0** <b>")); got != "Štampa <strong>4/0</strong> &lt;b&gt;" {
		t.Errorf("HTML = %q", got)
	}
}

func TestBalanceLines(t *testing.T) {
	got := BalanceLines([]string{"a **b", "c", "d** e", "**f**"})
	want := []string{"a **b**", "**c**", "**d** e", "**f**"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("BalanceLines = %#v, want %#v", got, want)
	}
}
