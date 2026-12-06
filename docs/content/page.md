# `<page>`

One navigable URL: its identity in navigation and search, and its content. Back to [content guide](README.md).

```xml
<page path="/privacy" lang="en" name="Privacy" icon="[lock]" rank="10" info="How this site handles data.">
    <hero name="Privacy" info="…"/>
</page>
```

## Rules

- `path` and `name` are **required**. `path` must be absolute (`/…`), contain no `\`, `?`, `#` or `%`, and no `.`/`..` segments.
- The same `path` may appear once per `lang`; they are alternates of one page (`hreflang` is emitted). Keep them in one file.
- Pages for projects, events and blogs are **generated**; do not write `<page>` for them.
- Allowed children: `<hero>`, `<expertise>`, `<desk>`, `<style>`. Each child becomes a section or tab of the page, in document order.
- `<style src="x.css" media="print"/>` as a child is a page-specific stylesheet, copied as written (no scoping). Start its selectors with the page's body class so it stays page-specific. Pages swap without reload, so the page JSON lists its styles and the client adds/removes the matching `<link>`.
- Breadcrumbs, dropdowns and the sitemap come from `path` depth: the divider after crumb C lists C then C's children (pages exactly one segment deeper), `rank` descending then name, at most 10, then a link to the sitemap.

## Attributes

| Attribute | Meaning |
|---|---|
| `path` | **Required.** URL path |
| `name` | **Required.** Title; breadcrumb, dropdown and head-navigation label |
| `lang` | Language; default is `config.default_language` |
| `icon` | Icon in head navigation (`[token]` or character) |
| `rank` | Number; higher is earlier in navigation order. Unranked pages sort after ranked ones |
| `info` | Description (meta description, tooltip). Pages without one fall back to the site description; `check` warns about length |
| `menu` | `false` hides the page from dropdowns, suggestions and search |
| `noindex` | `true` removes it from search-engine files |
| `print` | Name of the `<print>` mode used when printing this page ([print.md](print.md)) |
| `image`, `cover`, `keywords`, `canonical`, `robots`, `lastmod` | SEO overrides |

Booleans: `noindex`, `menu`.

## Related

- Language dictionaries: `config.json.languages` ([README §4](README.md#4-configjson-non-content-settings)).
- Technical contract: [../feat/pages.md](../feat/pages.md).

A hero with bare `info` or `info=""` renders its mixed HTML/text body instead of an attribute description. Example: `<hero name="Privacy" info><p>This is the <b>new</b> privacy page.</p><action text="Home" link="/"/></hero>`. Text and simple reading markup retain source order; paragraphs, headings, lists, safe links, blockquotes and text decoration are allowed. Scripts, event/style attributes and unsafe link schemes are rejected. Items/actions remain in their own control areas. A valued `info="Description"` retains the existing plain-text rendering.
