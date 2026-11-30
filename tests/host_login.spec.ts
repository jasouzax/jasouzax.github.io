/* The real authored desk presents only local identity, clears passwords and opens again on logout. */
import { test, expect } from "./desk_fixture.ts"
import { build } from "esbuild"

test("host identity dialog supports retry, remember, cancellation and logout without provider requests", async ({ page }) => {
    let signed_in = false, login_attempts = 0, provider_requests = 0
    await page.route("https://accounts.google.com/**", route => { provider_requests++; return route.abort() })
    await page.route("**/api/_/session*", route => route.fulfill({ json: { user: signed_in ? { email: "local@localhost", name: "Local", role: "owner" } : null, csrf: signed_in ? "synthetic-csrf" : "", google_enabled: false, host_login: true } }))
    await page.route("**/api/_/auth/host", async route => {
        const data = route.request().postDataJSON()
        login_attempts++
        expect(data.username).toBe("local")
        expect(data.remember).toBe(true)
        if (data.password !== "synthetic-password") return route.fulfill({ status: 401, json: { error: { message: "Invalid host credentials" } } })
        signed_in = true
        await route.fulfill({ json: { signed_in: true } })
    })
    await page.route("**/api/_/auth/logout", route => { signed_in = false; return route.fulfill({ json: { signed_out: true } }) })
    await page.goto("/desk")
    const dialog = page.getByRole("dialog", { name: "Login with username" })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel("Username")).toBeFocused()
    await dialog.getByLabel("Username").fill("local@localhost")
    await dialog.getByLabel("Password").fill("wrong-synthetic")
    await dialog.getByLabel("Remember me").check()
    await dialog.getByRole("button", { name: "Login", exact: true }).click()
    await expect(dialog.getByRole("alert")).toHaveText("Invalid host credentials")
    await expect(dialog.getByLabel("Password")).toHaveValue("")
    await dialog.getByLabel("Password").fill("synthetic-password")
    await dialog.getByRole("button", { name: "Login", exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(login_attempts).toBe(2)
    await page.locator("#head_account > summary").click()
    await expect(page.locator('[data-sign="google"]')).not.toBeVisible()
    await expect(page.locator('[data-sign="drive"]')).not.toBeVisible()
    await expect(page.locator('[data-sign="delete"]')).not.toBeVisible()
    await page.locator('[data-sign="out"]').click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole("button", { name: "Close", exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(provider_requests).toBe(0)
})

test("offline Work keys are immutable across tabs, survive reload and never need Google Drive", async ({ page }) => {
    const bundle = await build({ stdin: { contents: 'export {open_local_vault} from "./desk/work/local.ts"; export {work_context} from "./desk/work/session.ts"; export {generate_owner_key} from "./shared/work/crypto.ts"', resolveDir: process.cwd() }, bundle: true, write: false, platform: "browser", format: "esm" })
    let provider_requests = 0, published: JsonWebKey | null = null, publications = 0
    await page.route("**/local-vault-test.js", route => route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text }))
    await page.route("**/api/_/session*", route => route.fulfill({ json: { user: { email: "local@localhost", name: "Local", role: "owner" }, csrf: "synthetic-csrf", google_enabled: false, host_login: true } }))
    await page.route("**/api/_/auth/drive", route => { provider_requests++; return route.fulfill({ status: 503, body: "Unexpected Drive request" }) })
    await page.route("https://www.googleapis.com/**", route => { provider_requests++; return route.abort() })
    await page.route("**/api/_/work/session", route => route.fulfill({ json: { csrf: "synthetic-csrf", owner_email: "local@localhost", owner_key: published ? { key_id: "local-owner-key", public_jwk: published } : null, room: null, guest_room: null } }))
    await page.route("**/api/_/work/owner-key", route => {
        const body = route.request().postDataJSON()
        expect(body.public_jwk.d).toBeUndefined()
        expect(body.private_jwk).toBeUndefined()
        if (published) expect(body.public_jwk).toEqual(published)
        published = body.public_jwk; publications++
        return route.fulfill({ json: { key_id: "local-owner-key" } })
    })
    await page.goto("/desk")
    const first = await page.evaluate(async () => {
        const path = "/local-vault-test.js", module = await import(path)
        const [left, right] = await Promise.all([module.open_local_vault("race@localhost"), module.open_local_vault("race@localhost")])
        const [one, two] = await Promise.all([module.generate_owner_key(), module.generate_owner_key()])
        const [a, b] = await Promise.all([left.create({ v: 2, owner: one }), right.create({ v: 2, owner: two })])
        const context = await module.work_context(true)
        return { immutable: a.owner.private_jwk.d === b.owner.private_jwk.d, error: context.error, storage: context.storage, key_saved: Boolean(context.vault?.value?.owner?.private_jwk?.d) }
    })
    expect(first).toEqual({ immutable: true, error: undefined, storage: "browser", key_saved: true })
    await page.reload()
    const restored = await page.evaluate(async () => { const path = "/local-vault-test.js", module = await import(path), context = await module.work_context(true); return { error: context.error, storage: context.storage, key_saved: Boolean(context.vault?.value?.owner?.private_jwk?.d) } })
    expect(restored).toEqual({ error: undefined, storage: "browser", key_saved: true })
    expect(publications).toBeGreaterThanOrEqual(2); expect(provider_requests).toBe(0)
})
