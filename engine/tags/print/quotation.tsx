/* Blank quotation fields are local document edits; only explicitly published identity is prefilled. */
import { jsx, fragment, type child } from "../../../shared/vnode/vnode.tsx"
import type { render_ctx } from "../page/context.tsx"
import { ui_text } from "../../load/model.ts"
import { print_hero, select_print } from "./model.ts"

export function render_quotation(ctx: render_ctx): child {
    const selected = select_print(ctx.model, ctx.page)
    if (!selected || (selected.attrs.layout ?? selected.attrs.name) !== "quotation" || ctx.page.node.attrs.private === "true") return null
    const text = (key: string) => ui_text(ctx.model, ctx.lang, `quotation_${key}`)
    const field = (key: string, suffix = "") => <span class="quotation_value" contenteditable="plaintext-only" role="textbox" aria-label={`${text(key)}${suffix}`} tabindex="0" spellcheck="false"/>
    const hero = print_hero(ctx.model, ctx.page)
    const columns = ["description", "quantity", "unit_price", "amount"]
    return <article class="quotation" aria-labelledby="quotation_title">
        <header class="quotation_header">
            <h1 id="quotation_title">{text("title")}</h1>
            <p class="quotation_subject">{ctx.page.name}</p>
            <div class="quotation_sender">
                {hero?.attrs.name ? <strong>{hero.attrs.name}</strong> : null}
                {hero?.children.filter(item => item.tag === "item" && item.attrs.print === "true").map(item => <p>{item.attrs.text ?? ""}</p>)}
            </div>
        </header>
        <dl class="quotation_details">{["recipient", "reference", "date", "valid_until", "currency"].map(key => <div class={`quotation_detail quotation_${key}`}><dt>{text(key)}</dt><dd>{field(key)}</dd></div>)}</dl>
        <table class="quotation_items">
            <thead><tr>{columns.map(key => <th scope="col">{text(key)}</th>)}</tr></thead>
            <tbody>{Array.from({ length: 6 }, (_, index) => <tr>{columns.map(key => <td>{field(key, ` ${index + 1}`)}</td>)}</tr>)}</tbody>
        </table>
        <dl class="quotation_totals">{["subtotal", "adjustments", "total"].map(key => <div><dt>{text(key)}</dt><dd>{field(key)}</dd></div>)}</dl>
        <section class="quotation_notes"><h2>{text("notes")}</h2>{field("notes")}</section>
    </article>
}
