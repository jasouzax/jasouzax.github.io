/* The real authored desk presents only local identity, clears passwords and opens again on logout. */
import { test, expect } from "./desk_fixture.ts"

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
