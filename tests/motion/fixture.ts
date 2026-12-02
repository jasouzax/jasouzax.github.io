import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Motion_Fixture } from "./profile.ts"

export function motion_fixture(out: string): Motion_Fixture {
    const manifest = JSON.parse(readFileSync(join(out, 'assets/themes/manifest.json'), 'utf8')) as Record<string, { css: string }>
    const html = readFileSync(join(out, 'index.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, '')
    return { html, css: Object.values(manifest).map(theme => readFileSync(join(out, theme.css.replace(/^\//, '')), 'utf8')).join('\n'), themes: Object.keys(manifest).sort() }
}
