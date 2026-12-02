# Print modes

> Status checklist and technical contract. Overview of all features: [README.md](README.md). Developer entry: [../README.md](../README.md).

- **Code:** `engine/tags/print/model.ts`, `engine/tags/print/rirekisho.tsx`, `shared/print/form.tsx`, `desk/site/print.ts`, `content/portfolio.print.css`
- **Related guides:** [docs/content/print.md](../content/print.md)
- **Component numbers** such as `1.4` are stable ids used across the docs (index in [README.md](README.md#component-number-index)).

## Status

- [?] Print SCSS, fonts and assets compile behind print-only media.
- [?] Research paper layout: opt-in project printing, ordered nested research, public/language isolation, paper sizes and page numbers.
- [?] Blog book layout: nested public chapters, language isolation, linked contents, page numbers and chapter-aware build invalidation. Markdown/code/published images print; dynamic executable windows stay on the website.

`[x]` implemented and verified, `[ ]` still to do, `~~struck~~` cancelled or superseded. A checked parent needs all its children checked.

- [x] Select the `<print>` root by page language: exact, prefix wildcard, then `*` (1.13)
- [x] Use only published hero data for personal print details
- [x] Preserve the `beforeprint` date/age refresh (3.10)
- [?] Quotation layout with blank, document-local editable fields and authored print styles/fonts.

## Contract

*This is the target contract; a described capability is not a claim that it has shipped. The status list above is authoritative.*

## 1.13 Print `<print>`

**Objective.** Turn pages into useful paper or PDF (a resume, a Japanese resume form, a quotation, a research summary) without printing personal data the owner never published.

**Solution.** `<print>` is a root element like `<theme>`, but it applies only in print mode, and only for the languages it names. A page chooses which one to use with its `print` attribute (`print="resume"`). All print behavior is determined by this element: nothing else in content changes how a page prints. For a page in language L the engine picks the `<print>` named by the page whose `lang` matches best (exact, then prefix wildcard such as `en*`, then `*`).

The engine emits print-only markup (hidden on screen) for pages that name a print mode, using the print mode's layout, and the print mode's styles format it. **Only published information is used.** Personal details come from the matching landing page's first `<hero>` (name and boolean `<item print>` text); history comes from `<expertise>` (events by `type`, featured projects, skills with their stacks). Any value that is missing is printed as a placeholder (an empty box or line); nothing is invented, and no other personal source exists. This protects the owner: a form such as the 履歴書 can never expose more than the owner chose to publish.

Quotation recipient, commercial details and amounts start blank and can be edited in the current document under print emulation. They are never read from an account or saved session, uploaded or persisted.

**Interface.**

| Element | Attributes | Meaning |
|---|---|---|
| `<print>` | `name` (the mode: `resume`, `rirekisho`, `quotation`, `research`, ...), `lang` (`list`, wildcards allowed, default `*`), `size` (paper, e.g. `a4`), `layout` (built-in print layout; default is `name`) | Root |
| `<style>`, `<font>` | as in `<theme>` | Print appearance, scoped to print mode |

Résumé name and contacts follow the public-only field mapping in [the authoring guide](../content/print.md); fields such as birth date and profile photo stay blank unless edited locally. Dates and age in a résumé are the build date until the browser replaces them with the day of printing (3.10). Quotation dates start empty.

## 3.10 Print runtime

On `beforeprint`, refreshes résumé date/age and hides quotation editing outlines/carets. Quotation values use native plain-text editing and retain their current document values during printing. Reload resets them. No client account or session data is read for the quotation.
