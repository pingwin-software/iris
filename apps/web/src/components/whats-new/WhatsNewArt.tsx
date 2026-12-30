import type { WhatsNewId } from "@/lib/whats-new";
import { SantaHat } from "@/components/holiday/SantaHat";
import "@/components/home/feature-scenes.css";

/**
 * Each What's new entry's moving picture: a small piece of the screen it is
 * about, playing on a loop. Built from the landing page's scene kit
 * (`feature-scenes.css`: `hs-at-N` builds a part in at N% of the cycle, an
 * `hs-fx-*` class picks the effect), so it follows the theme and, under
 * reduced motion, rests on its finished frame, which still tells the story.
 * Every scene has the same box (viewBox 240 × 96), so the dialog never
 * changes size from one page to the next.
 */

type Effect = "grow-x" | "grow-y" | "fade" | "fade-out" | "pop" | "draw" | "slide" | "drop";

function fx(effect: Effect, at: number): string {
  return `hs-fx-${effect} hs-at-${at}`;
}

const BULBS = ["#e5484d", "#f5b83d", "#30a46c", "#4c8df6"];

/** Holiday decorations: the string of lights comes on, it snows, and the flower gets its hat. */
const holiday = (
  <>
    <rect className="hs-card" x="16" y="8" width="208" height="80" rx="2" />
    <path className="hs-line" fill="none" d="M16 9 Q42 21 68 9 Q94 21 120 9 Q146 21 172 9 Q198 21 224 9" />
    {[29, 55, 81, 107, 133, 159, 185, 211].map((x, i) => (
      <ellipse key={x} className={fx("pop", 5 + (i % 4) * 5)} cx={x} cy="18" rx="3" ry="4.2" fill={BULBS[i % 4]} />
    ))}
    {[[40, 40], [62, 66], [84, 46], [156, 44], [178, 70], [202, 48], [50, 80], [190, 34]].map(([x, y], i) => (
      <circle key={x} className={fx("drop", 20 + (i % 4) * 10)} cx={x} cy={y} r="2.2" fill="#a9c3da" />
    ))}
    <g fill="none" strokeWidth="2.2" strokeLinecap="round" transform="translate(94 36) scale(1.08)">
      <path className="hs-line" d="M24 30V44M24 29C18 26 13 27 10 33M24 29C30 26 35 27 38 33" />
      <path className="hs-acc-line" d="M24 29C19 23 19 13 24 7C29 13 29 23 24 29Z" />
    </g>
    <g className={fx("drop", 55)}>
      <SantaHat transform="translate(120 45) rotate(10) scale(0.6)" />
    </g>
  </>
);

/** The dialog itself: a bell rings and a little card with a demo pops up. */
const whatsNew = (
  <>
    <rect className="hs-card" x="16" y="12" width="92" height="72" rx="2" />
    <rect className="hs-soft" x="26" y="24" width="40" height="5" />
    <rect className="hs-soft" x="26" y="36" width="64" height="4" />
    <rect className="hs-soft" x="26" y="46" width="56" height="4" />
    <rect className="hs-soft" x="26" y="56" width="60" height="4" />
    <g className={fx("pop", 5)}>
      <circle className="hs-acc" cx="104" cy="16" r="6" />
      <text className="hs-text-on" x="104" y="19" textAnchor="middle">1</text>
    </g>
    <path className={`hs-acc-line ${fx("draw", 15)}`} pathLength={1} d="M110 30 C130 30 132 48 140 48" />
    <g className={fx("pop", 25)}>
      <rect className="hs-card" x="140" y="14" width="86" height="70" rx="3" />
      <rect className="hs-acc-wash" x="148" y="22" width="70" height="28" rx="2" />
    </g>
    <circle className={`hs-acc ${fx("pop", 35)}`} cx="166" cy="36" r="5" />
    <rect className={`hs-acc ${fx("grow-x", 40)}`} x="176" y="34" width="32" height="4" />
    <rect className={`hs-ink ${fx("grow-x", 50)}`} x="148" y="58" width="46" height="4" />
    <rect className={`hs-mute ${fx("grow-x", 55)}`} x="148" y="66" width="62" height="3" />
    <rect className={`hs-acc ${fx("slide", 65)}`} x="196" y="72" width="22" height="8" rx="1" />
  </>
);

/** Dashboard: a company is picked and its orders line up with revenue and profit. */
const companyOrders = (
  <>
    <rect className="hs-card" x="12" y="10" width="216" height="18" rx="2" />
    <circle className="hs-mute" cx="22" cy="19" r="3" />
    <rect className="hs-soft" x="30" y="17" width="40" height="4" />
    <rect className={`hs-ink ${fx("grow-x", 5)}`} x="30" y="17" width="58" height="4" />
    <rect className={`hs-acc-wash ${fx("fade", 5)}`} x="12" y="10" width="216" height="18" rx="2" />
    {[0, 1, 2].map((row) => (
      <g key={row} className={fx("slide", 20 + row * 10)}>
        <rect className="hs-card" x="12" y={36 + row * 18} width="216" height="14" />
        <rect className="hs-acc" x="20" y={41 + row * 18} width="22" height="4" />
        <rect className="hs-mute" x="50" y={41 + row * 18} width={[60, 44, 52][row]} height="4" />
        <text className="hs-text hs-tnum" x="176" y={46 + row * 18} textAnchor="end">
          {["48.000", "21.500", "33.200"][row]}
        </text>
        <text className="hs-text hs-tnum hs-acc-text" x="220" y={46 + row * 18} textAnchor="end">
          {["+12%", "+8%", "+15%"][row]}
        </text>
      </g>
    ))}
    <path className={`hs-ink-line ${fx("pop", 60)}`} d="M120 70 l0 9 l3 -3 l3 5 l2 -1 l-3 -5 l4 0 Z" />
  </>
);

/** Packages: boxes drop on a scale, the weight adds up and the PAKETI box fills in. */
const packages = (
  <>
    <rect className="hs-ink" x="22" y="78" width="80" height="6" rx="1" />
    <rect className="hs-card" x="44" y="84" width="36" height="6" />
    <g className={fx("drop", 5)}>
      <rect className="hs-card" x="30" y="58" width="30" height="20" />
      <line className="hs-line" x1="45" y1="58" x2="45" y2="78" />
    </g>
    <g className={fx("drop", 20)}>
      <rect className="hs-card" x="64" y="62" width="26" height="16" />
      <line className="hs-line" x1="77" y1="62" x2="77" y2="78" />
    </g>
    <text className={`hs-text-strong ${fx("fade-out", 20)}`} x="62" y="40" textAnchor="middle">4,2 kg</text>
    <text className={`hs-text-strong hs-acc-text ${fx("fade", 20)}`} x="62" y="40" textAnchor="middle">7,0 kg</text>
    <rect className="hs-card" x="128" y="12" width="96" height="74" />
    <text className="hs-text hs-caps" x="136" y="25">PAKETI</text>
    {[0, 1, 2].map((row) => (
      <g key={row}>
        <line className="hs-line hs-dashed" x1="136" y1={40 + row * 14} x2="216" y2={40 + row * 14} />
        {row < 2 ? (
          <rect className={`hs-ink ${fx("grow-x", 35 + row * 12)}`} x="138" y={34 + row * 14} width={row ? 52 : 64} height="4" />
        ) : null}
      </g>
    ))}
    <text className={`hs-text hs-acc-text ${fx("fade", 65)}`} x="216" y="80" textAnchor="end">~ 650 RSD</text>
  </>
);

/** The update strip: it slides in at the top, the button is pressed, the page refreshes. */
const updateBanner = (
  <>
    <rect className="hs-card" x="20" y="8" width="200" height="80" rx="2" />
    <g className={fx("drop", 10)}>
      <rect className="hs-acc-wash" x="20" y="8" width="200" height="16" />
      <circle className="hs-acc" cx="30" cy="16" r="3" />
      <rect className="hs-ink" x="38" y="14" width="110" height="4" />
      <rect className="hs-acc" x="180" y="11" width="34" height="10" rx="1" />
      <text className="hs-text-on" x="197" y="18.5" textAnchor="middle">↻</text>
    </g>
    {[0, 1, 2].map((row) => (
      <rect key={row} className="hs-soft" x="32" y={36 + row * 14} width={[120, 150, 96][row]} height="5" />
    ))}
    <g className={fx("pop", 45)}>
      <path className="hs-ink-line" d="M190 30 l0 10 l3 -3 l3 5 l2 -1 l-3 -5 l4 0 Z" />
    </g>
    <path className={`hs-acc-line hs-thick ${fx("draw", 60)}`} pathLength={1} d="M178 56 A12 12 0 1 1 190 70" />
  </>
);

/** Long order print: rows fill the first sheet, the rest drop onto a second one. */
const longOrderPrint = (
  <>
    <rect className="hs-card" x="28" y="6" width="72" height="86" rx="2" />
    <rect className="hs-ink" x="44" y="12" width="40" height="5" />
    {[0, 1, 2, 3, 4].map((row) => (
      <rect key={row} className={`hs-mute ${fx("grow-x", 5 + row * 5)}`} x="36" y={26 + row * 8} width="56" height="3" />
    ))}
    <rect className={`hs-acc ${fx("fade", 30)}`} x="36" y="68" width="40" height="3" />
    <rect className="hs-ink" x="36" y="78" width="48" height="5" />
    <path className={`hs-acc-line ${fx("draw", 35)}`} pathLength={1} d="M100 70 C118 70 122 40 140 40" />
    <g className={fx("drop", 40)}>
      <rect className="hs-card" x="140" y="6" width="72" height="86" rx="2" />
      <rect className="hs-ink" x="148" y="12" width="56" height="4" />
    </g>
    {[0, 1, 2, 3, 4, 5].map((row) => (
      <rect key={row} className={`hs-mute ${fx("grow-x", 45 + row * 5)}`} x="148" y={26 + row * 8} width="56" height="3" />
    ))}
  </>
);

/** Live PDV: a price is retyped and the PDV and total under the lines follow. */
const livePdv = (
  <>
    <rect className="hs-card" x="12" y="10" width="216" height="22" rx="2" />
    <rect className="hs-mute" x="20" y="19" width="70" height="4" />
    <rect className="hs-card" x="140" y="15" width="40" height="12" />
    <text className={`hs-text hs-tnum ${fx("fade-out", 20)}`} x="176" y="24" textAnchor="end">1.000</text>
    <text className={`hs-text-strong hs-tnum hs-acc-text ${fx("fade", 20)}`} x="176" y="24" textAnchor="end">1.500</text>
    <text className={`hs-text hs-tnum ${fx("fade", 30)}`} x="220" y="24" textAnchor="end">PDV 20%</text>
    <line className="hs-line" x1="120" y1="44" x2="228" y2="44" />
    <text className="hs-text" x="124" y="56">Osnovica</text>
    <text className="hs-text" x="124" y="70">PDV 20%</text>
    <text className="hs-text-strong" x="124" y="86">Ukupno</text>
    <text className={`hs-text hs-tnum ${fx("fade-out", 35)}`} x="226" y="56" textAnchor="end">1.000</text>
    <text className={`hs-text hs-tnum ${fx("fade", 35)}`} x="226" y="56" textAnchor="end">1.500</text>
    <text className={`hs-text hs-tnum ${fx("fade-out", 45)}`} x="226" y="70" textAnchor="end">200</text>
    <text className={`hs-text hs-tnum ${fx("fade", 45)}`} x="226" y="70" textAnchor="end">300</text>
    <text className={`hs-text-strong hs-tnum ${fx("fade-out", 55)}`} x="226" y="86" textAnchor="end">1.200</text>
    <text className={`hs-text-strong hs-tnum hs-acc-text ${fx("fade", 55)}`} x="226" y="86" textAnchor="end">1.800</text>
  </>
);

/** Catalog prices: the new price flies from the order into the catalog card. */
const catalogPrices = (
  <>
    <rect className="hs-card" x="12" y="16" width="96" height="64" rx="2" />
    <text className="hs-text hs-caps" x="20" y="29">NALOG</text>
    <rect className="hs-mute" x="20" y="40" width="44" height="4" />
    <text className="hs-text-strong hs-tnum hs-acc-text" x="100" y="45" textAnchor="end">1.500</text>
    <rect className="hs-soft" x="20" y="54" width="60" height="4" />
    <rect className="hs-soft" x="20" y="64" width="50" height="4" />
    <path className={`hs-acc-line ${fx("draw", 15)}`} pathLength={1} d="M108 42 C130 42 132 30 150 30" />
    <rect className="hs-card" x="150" y="12" width="78" height="36" rx="2" />
    <text className="hs-text hs-caps" x="158" y="25">CENOVNIK</text>
    <text className={`hs-text hs-tnum ${fx("fade-out", 35)}`} x="220" y="40" textAnchor="end">1.200</text>
    <text className={`hs-text-strong hs-tnum hs-acc-text ${fx("fade", 35)}`} x="220" y="40" textAnchor="end">1.500</text>
    <g className={fx("pop", 55)}>
      <rect className="hs-acc-wash" x="150" y="56" width="78" height="28" rx="2" />
      <text className="hs-text" x="158" y="68">Otvoreni nalozi?</text>
      <rect className="hs-acc" x="196" y="73" width="26" height="7" rx="1" />
    </g>
  </>
);

/** Catalog links: the cursor clicks an item name and its catalog card opens. */
const catalogLinks = (
  <>
    <rect className="hs-card" x="12" y="14" width="110" height="68" rx="2" />
    {[0, 1, 2].map((row) => (
      <g key={row}>
        <rect className={row === 1 ? "hs-acc" : "hs-mute"} x="20" y={26 + row * 18} width={[56, 64, 48][row]} height="4" />
        <line className={`hs-acc-line ${row === 1 ? fx("grow-x", 15) : "hs-no-fill"}`} x1="20" y1={33 + row * 18} x2={row === 1 ? 84 : 20} y2={33 + row * 18} />
      </g>
    ))}
    <path className={`hs-ink-line ${fx("pop", 20)}`} d="M70 48 l0 9 l3 -3 l3 5 l2 -1 l-3 -5 l4 0 Z" />
    <path className={`hs-acc-line ${fx("draw", 35)}`} pathLength={1} d="M122 46 C138 46 140 30 150 30" />
    <g className={fx("pop", 50)}>
      <rect className="hs-card" x="150" y="14" width="78" height="68" rx="2" />
      <text className="hs-text hs-caps" x="158" y="27">CENOVNIK</text>
      <rect className="hs-acc" x="158" y="36" width="54" height="5" />
      <rect className="hs-soft" x="158" y="48" width="60" height="4" />
      <rect className="hs-soft" x="158" y="58" width="44" height="4" />
      <text className="hs-text-strong hs-tnum" x="220" y="76" textAnchor="end">1.500</text>
    </g>
  </>
);

/** Bulk costs: one cost typed, the same-named rows fill in, one save. */
const bulkCosts = (
  <>
    <rect className="hs-card" x="12" y="8" width="216" height="80" rx="2" />
    {[0, 1, 2, 3].map((row) => (
      <g key={row}>
        <line className="hs-line" x1="20" y1={26 + row * 16} x2="220" y2={26 + row * 16} />
        <rect className="hs-acc" x="20" y={17 + row * 16} width="20" height="4" />
        <rect className="hs-mute" x="48" y={17 + row * 16} width={row % 2 ? 40 : 52} height="4" />
        <rect className="hs-card" x="176" y={13 + row * 16} width="36" height="11" />
        <text className={`hs-text hs-tnum hs-acc-text ${fx("fade", row === 0 ? 10 : 25 + row * 5)}`} x="208" y={21 + row * 16} textAnchor="end">
          {row % 2 ? "240" : "400"}
        </text>
      </g>
    ))}
    <g className={fx("pop", 60)}>
      <rect className="hs-acc" x="176" y="74" width="44" height="10" rx="1" />
      <text className="hs-text-on" x="198" y="81.5" textAnchor="middle">✓</text>
    </g>
  </>
);

/** Company picker: a jumbled list settles into A to Z. */
const companySort = (
  <>
    <rect className="hs-card" x="60" y="8" width="120" height="16" rx="2" />
    <rect className="hs-mute" x="68" y="14" width="60" height="4" />
    <path className="hs-ink-line" d="M166 13 l4 4 l4 -4" />
    <rect className="hs-card" x="60" y="26" width="120" height="62" />
    {["Žika", "ABC", "Čačak", "Cvet"].map((name, row) => (
      <text key={name} className={`hs-text ${fx("fade-out", 25)}`} x="70" y={40 + row * 14}>{name}</text>
    ))}
    {["ABC", "Cvet", "Čačak", "Žika"].map((name, row) => (
      <text key={name} className={`hs-text-strong ${fx("slide", 30 + row * 8)}`} x="70" y={40 + row * 14}>{name}</text>
    ))}
    <text className={`hs-text hs-acc-text ${fx("pop", 70)}`} x="172" y="82" textAnchor="end">A→Ž</text>
  </>
);

/** Print layout: the sheet's blocks, one picked up and dropped somewhere else, then saved. */
const printLayout = (
  <>
    <rect className="hs-card" x="14" y="12" width="52" height="16" rx="2" />
    <text className="hs-text" x="20" y="23">Potpis</text>
    <text className={`hs-text-strong hs-acc-text ${fx("pop", 55)}`} x="56" y="23.5">+</text>
    <rect className="hs-card" x="82" y="6" width="84" height="84" rx="1" />
    <rect className="hs-mute" x="88" y="12" width="48" height="10" />
    <rect className="hs-mute" x="140" y="12" width="20" height="10" />
    <rect className="hs-mute" x="88" y="26" width="72" height="12" />
    <rect className="hs-mute" x="88" y="42" width="48" height="26" />
    <rect className={`hs-acc ${fx("fade-out", 28)}`} x="140" y="42" width="20" height="12" />
    <g className={fx("slide", 32)}>
      <rect className="hs-acc" x="88" y="72" width="34" height="12" />
      {[[86, 70], [120, 70], [86, 82], [120, 82]].map(([x, y]) => (
        <rect key={`${x}-${y}`} className="hs-card" x={x} y={y} width="4" height="4" />
      ))}
    </g>
    <rect className={`hs-mute ${fx("fade", 44)}`} x="126" y="72" width="34" height="12" />
    <rect className={`hs-mute ${fx("grow-x", 40)}`} x="140" y="42" width="20" height="26" />
    <g className={fx("pop", 68)}>
      <rect className="hs-acc" x="180" y="40" width="44" height="14" rx="1" />
      <text className="hs-text-on" x="202" y="50" textAnchor="middle">✓</text>
    </g>
  </>
);

/** Order formatting: a line typed as is, one word turns bold, the Dorada box fills in. */
const orderFormatting = (
  <>
    <rect className="hs-card" x="12" y="8" width="136" height="80" rx="2" />
    <g className={fx("pop", 10)}>
      <rect className="hs-card" x="100" y="14" width="42" height="13" rx="2" />
      <text className="hs-text-strong hs-acc-text" x="107" y="24">B</text>
      <text className="hs-text" x="118" y="24">AA</text>
      <text className="hs-text" x="131" y="24">aa</text>
    </g>
    <text className={`hs-text ${fx("slide", 20)}`} x="20" y="46">Vizit karte</text>
    <text className={`hs-text ${fx("fade-out", 45)}`} x="64" y="46">4/4</text>
    <text className={`hs-text-strong hs-acc-text ${fx("fade", 45)}`} x="64" y="46">4/4</text>
    <rect className={`hs-mute ${fx("grow-x", 30)}`} x="20" y="58" width="96" height="3" />
    <rect className={`hs-mute ${fx("grow-x", 35)}`} x="20" y="68" width="70" height="3" />
    <rect className="hs-card" x="160" y="8" width="68" height="80" rx="2" />
    <text className="hs-text" x="166" y="20">PAKETI</text>
    <line className="hs-line" x1="160" y1="30" x2="228" y2="30" />
    <text className={`hs-text-strong hs-acc-text ${fx("pop", 55)}`} x="166" y="42">DORADA</text>
    <rect className={`hs-acc ${fx("grow-x", 62)}`} x="166" y="50" width="50" height="3" />
    <rect className={`hs-mute ${fx("grow-x", 68)}`} x="166" y="60" width="38" height="3" />
  </>
);

/** Less scrolling: a long form slides under a bar that stays, then Save is pressed. */
const lessScrolling = (
  <>
    <rect className="hs-card" x="50" y="6" width="140" height="84" rx="2" />
    {[34, 48, 62, 76].map((y, row) => (
      <rect key={y} className={`hs-mute ${fx("fade-out", 20 + row * 4)}`} x="60" y={y} width={110 - row * 14} height="6" />
    ))}
    {[34, 48, 62, 76].map((y, row) => (
      <rect key={y} className={`hs-mute ${fx("slide", 34 + row * 4)}`} x="60" y={y} width={70 + row * 12} height="6" />
    ))}
    <rect className="hs-card" x="50" y="6" width="140" height="20" />
    <text className="hs-text-strong" x="58" y="19.5">23.750 RSD</text>
    <g className={fx("pop", 58)}>
      <rect className="hs-acc" x="142" y="9.5" width="42" height="13" rx="1" />
      <text className="hs-text-on" x="163" y="19" textAnchor="middle">✓</text>
    </g>
  </>
);

/** Quick costs: three empty fields fill in one after another, Enter between them. */
const quickCosts = (
  <>
    {["400", "1.250", "90"].map((cost, row) => (
      <g key={cost}>
        <rect className="hs-mute" x="20" y={18 + row * 24} width={70 - row * 12} height="5" />
        <rect className="hs-card" x="112" y={11 + row * 24} width="54" height="18" rx="1" />
        <text className={`hs-text-strong ${fx("pop", 15 + row * 20)}`} x="160" y={23.5 + row * 24} textAnchor="end">{cost}</text>
        {row < 2 && (
          <text className={`hs-text hs-acc-text ${fx("fade", 25 + row * 20)}`} x="176" y={24 + row * 24}>↵</text>
        )}
      </g>
    ))}
    <g className={fx("pop", 72)}>
      <rect className="hs-acc" x="184" y="59" width="40" height="18" rx="1" />
      <text className="hs-text-on" x="204" y="71.5" textAnchor="middle">✓</text>
    </g>
  </>
);

/** Special items: the old name goes, the new one comes, with special services on a tab below. */
const specialItems = (
  <>
    <text className={`hs-text ${fx("fade-out", 15)}`} x="20" y="22">Katalog</text>
    <text className={`hs-text-strong ${fx("fade", 22)}`} x="20" y="22">Cenovnik</text>
    <line className="hs-line" x1="20" y1="44" x2="220" y2="44" />
    <text className="hs-text" x="20" y="39">Usluge</text>
    <text className="hs-text" x="62" y="39">Artikli</text>
    <text className={`hs-text-strong hs-acc-text ${fx("pop", 38)}`} x="104" y="39">Posebne usluge</text>
    {[52, 66, 80].map((y, row) => (
      <g key={y} className={fx("slide", 50 + row * 8)}>
        <rect className="hs-mute" x="20" y={y} width={96 - row * 18} height="5" />
        <rect className="hs-mute" x="190" y={y} width="30" height="5" />
      </g>
    ))}
  </>
);

const SCENES: Record<WhatsNewId, React.JSX.Element> = {
  lessScrolling,
  quickCosts,
  specialItems,
  holiday,
  printLayout,
  orderFormatting,
  longOrderPrint,
  livePdv,
  catalogPrices,
  catalogLinks,
  bulkCosts,
  companySort,
  whatsNew,
  companyOrders,
  packages,
  updateBanner,
};

export function WhatsNewArt({ demo }: { demo: WhatsNewId }): React.JSX.Element {
  return (
    <div data-demo={demo} data-playing="true" className="iris-scene border border-[color:var(--iris-border-soft)] bg-background">
      <svg aria-hidden viewBox="0 0 240 96" className="block h-auto w-full" focusable="false">
        {SCENES[demo]}
      </svg>
    </div>
  );
}
