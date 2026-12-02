/* Print geometry is scoped to the selected quotation; authors can append styles and fonts. */
export function quotation_print_css(size = "a4"): string {
    const paper = ({ a4: "A4", a5: "A5", letter: "letter", legal: "legal" } as Record<string, string>)[size.toLowerCase()] ?? "A4"
    return `
@page { size: ${paper}; margin: 15mm; @bottom-center { content: counter(page); font: 9pt Arial, sans-serif; color: #333; } }
html:has(.quotation), body:has(.quotation) { height: auto !important; min-height: 0 !important; overflow: visible !important; background: white !important; color: black !important; scroll-snap-type: none !important; }
body:has(.quotation) { margin: 0 !important; padding: 0 !important; }
body:has(.quotation)::before, body:has(.quotation)::after, body:has(.quotation) > :not(main), body:has(.quotation) > main > :not(.quotation) { display: none !important; }
body:has(.quotation) > main, .quotation { display: block !important; position: static !important; width: auto !important; max-width: none !important; height: auto !important; min-height: 0 !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; }
.quotation { font: 11pt/1.4 var(--quotation-font, Arial), sans-serif !important; overflow-wrap: anywhere; }
.quotation, .quotation * { color: black !important; background: transparent !important; text-shadow: none !important; box-shadow: none !important; animation: none !important; transition: none !important; box-sizing: border-box; }
.quotation_header { display: block !important; position: static !important; margin: 0 0 1.5em; }
.quotation h1 { font: bold 22pt/1.2 var(--quotation-font, Arial), sans-serif !important; margin: 0 0 .5em !important; }
.quotation h2 { font: bold 11pt/1.4 var(--quotation-font, Arial), sans-serif !important; margin: 1em 0 .5em; }
.quotation p { margin: .25em 0 !important; }
.quotation_sender { margin-top: 1em; }
.quotation dl { margin: 1em 0; }
.quotation dl > div { display: grid; grid-template-columns: minmax(7em, 1fr) minmax(0, 3fr); gap: 1em; break-inside: avoid; }
.quotation dt, .quotation dd { margin: 0; padding: .25em 0; }
.quotation dt { font-weight: bold; }
.quotation_value { display: block; min-height: 1.5em; white-space: pre-wrap; border-bottom: .5pt solid #999; overflow-wrap: anywhere; }
.quotation_value:focus { outline: 2px solid #333; outline-offset: 2px; }
.quotation_items { display: table !important; table-layout: fixed; border-collapse: collapse; width: 100%; margin: 1.5em 0; }
.quotation_items thead { display: table-header-group !important; }
.quotation_items tbody { display: table-row-group !important; }
.quotation_items tr { display: table-row !important; break-inside: avoid; }
.quotation_items th, .quotation_items td { display: table-cell !important; border: .5pt solid #555; padding: .5em; text-align: start; vertical-align: top; }
.quotation_items th:first-child { width: 49%; }
.quotation_items td .quotation_value { min-height: 2em; border: 0; }
.quotation_totals { margin-left: 35% !important; break-inside: avoid; }
.quotation_totals > div { grid-template-columns: minmax(10em, 1.4fr) minmax(0, 2fr) !important; }
.quotation_notes { break-inside: avoid; }
html[data-rireki-printing] .quotation_value { outline: none !important; caret-color: transparent !important; }
`
}
