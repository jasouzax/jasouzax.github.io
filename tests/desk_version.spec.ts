/** Lazy public Version menu loading, merge nesting, immutable map, refs and offline snapshot retention. */
import { test, expect } from "./desk_fixture.ts"

test("Version displays merge groups, refs and a read-only graph; failed refresh preserves history", async ({ page }) => {
    const oid = (digit: string) => digit.repeat(40)
    const commits = [
        { id: oid("f"), parents: [oid("d"), oid("e")], timestamp: 1700000040, subject: "Merge feature" },
        { id: oid("d"), parents: [oid("a")], timestamp: 1700000030, subject: "Main change" },
        { id: oid("e"), parents: [oid("a")], timestamp: 1700000020, subject: "Feature change" },
        { id: oid("a"), parents: [], timestamp: 1700000010, subject: "Initial" },
    ]
    let requests = 0, offline = false
    await page.route('https://repo.jasouza.com/stesis/_/**', async route => {
        requests++
        const url = new URL(route.request().url())
        const headers = { 'access-control-allow-origin': '*' }
        if (offline) return route.fulfill({ status: 503, headers, json: { error: { code: 'offline' } } })
        if (url.pathname.endsWith('/refs')) return route.fulfill({ headers, json: { refs: [
            { name: 'refs/heads/main', hash: oid('f'), commit: oid('f') },
            { name: 'refs/heads/feature', hash: oid('e'), commit: oid('e') },
            { name: 'refs/tags/v1', hash: oid('b'), commit: oid('f') },
        ] } })
        return route.fulfill({ headers, json: { commits: url.searchParams.get('ref') === oid('e') ? commits.slice(2) : commits } })
    })
    await page.goto('/projects/stesis')
    expect(requests).toBe(0)
    const toggle = page.locator('#head_menu')
    if (!(await toggle.getAttribute('open') !== null)) await toggle.locator(':scope > summary').click()
    await page.locator('.desk_side_tabs_drop > summary').filter({ hasText: /Version$/ }).click()
    const panel = page.locator('.desk_side_page[data-version-url]'), options = page.locator('.version_tools')
    await expect(panel.locator('.version_entries > .desk_side_item')).toHaveCount(3)
    await expect(panel.locator('.version_entries > .desk_side_item').first().locator('.desk_side_item_sub .desk_side_item_name')).toHaveText('Feature change')
    await expect(options.getByLabel('Branch or tag')).toBeVisible()
    await page.locator('.desk_side_mode').click()
    const node = page.locator(`[data-map-id="${oid('f')}"]`)
    await expect(node).toHaveCSS('left', '40px')
    await node.locator('a').focus(); await page.keyboard.press('Shift+ArrowRight')
    await expect(node).toHaveCSS('left', '40px')
    await expect(node).toContainText('v1')
    await page.locator('.desk_side_mode').click()
    await options.getByLabel('Branch or tag').selectOption('refs/heads/feature')
    await expect(panel.locator('.version_entries > .desk_side_item')).toHaveCount(2)
    offline = true
    await options.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(options.getByRole('status')).toContainText('unavailable')
    await expect(panel.locator('.version_entries > .desk_side_item')).toHaveCount(2)
})

test("Version appends pinned older pages, retains failed loads and resets on branch selection", async ({ page }) => {
    const oid = (index: number) => index.toString(16).padStart(40, "0")
    const commits = Array.from({ length: 102 }, (_, index) => ({ id: oid(102 - index), parents: index < 101 ? [oid(101 - index)] : [], timestamp: 1700000000 - index, subject: `Commit ${102 - index}` }))
    const cursor = `${commits[0].id}:100`
    let offline = false, mismatch = false
    const continuation: string[] = []
    await page.route('https://repo.jasouza.com/stesis/_/**', async route => {
        const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' }
        if (url.pathname.endsWith('/refs')) return route.fulfill({ headers, json: { refs: [{ name: 'refs/heads/older', hash: commits[101].id }] } })
        if (url.pathname.endsWith('/tree')) return route.fulfill({ headers, json: { entries: [] } })
        if (url.searchParams.has('cursor')) {
            continuation.push(url.searchParams.get('cursor')!)
            if (offline) return route.fulfill({ status: 503, headers })
            return route.fulfill({ headers, json: { commits: mismatch ? [commits[0]] : commits.slice(100), next: null } })
        }
        return route.fulfill({ headers, json: url.searchParams.get('ref') === commits[101].id ? { commits: commits.slice(101), next: null } : { commits: commits.slice(0, 100), next: cursor } })
    })
    await page.goto('/projects/stesis')
    const toggle = page.locator('#head_menu')
    if (await toggle.getAttribute('open') === null) await toggle.locator(':scope > summary').click()
    await page.locator('.desk_side_tabs_drop > summary').filter({ hasText: /Version$/ }).click()
    const panel = page.locator('.desk_side_page[data-version-url]'), options = page.locator('.version_tools')
    const entries = panel.locator('.version_entries .desk_side_item'), older = options.getByRole('button', { name: 'Load older commits', exact: true })
    await expect(entries).toHaveCount(100)
    await expect(older).toBeVisible()
    await options.getByRole('button', { name: 'Browse files at selected commit', exact: true }).click()
    await expect(panel.locator('.version_files')).toBeVisible()
    await expect(older).toBeHidden()
    await options.getByRole('button', { name: 'Back to history', exact: true }).click()
    await expect(older).toBeVisible()
    offline = true
    await older.click()
    await expect(options.getByRole('status')).toContainText('unavailable')
    await expect(entries).toHaveCount(100)
    offline = false; mismatch = true
    await older.click()
    await expect(options.getByRole('status')).toContainText('unavailable')
    await expect(entries).toHaveCount(100)
    mismatch = false
    await older.click()
    await expect(entries).toHaveCount(102)
    await expect(older).toBeHidden()
    expect(continuation).toEqual([cursor, cursor, cursor])
    await options.getByLabel('Branch or tag').selectOption('refs/heads/older')
    await expect(entries).toHaveCount(1)
    await expect(options.getByRole('status')).toHaveText('1 commits')
    await options.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(entries).toHaveCount(1)
    await expect(older).toBeHidden()
})

test("Version browses a selected historical tree and opens pinned file bytes without writing the repository", async ({ page }) => {
    const latest = 'f'.repeat(40), older = 'a'.repeat(40), hash = 'b'.repeat(40)
    const calls: { operation: string, ref: string | null, path: string | null, method: string }[] = []
    let offline = false
    await page.route('https://repo.jasouza.com/stesis/_/**', async route => {
        const request = route.request(), url = new URL(request.url()), operation = url.pathname.split('/').pop()!
        const headers = { 'access-control-allow-origin': '*' }
        calls.push({ operation, ref: url.searchParams.get('ref'), path: url.searchParams.get('path'), method: request.method() })
        if (operation === 'refs') return route.fulfill({ headers, json: { refs: [] } })
        if (operation === 'log') return route.fulfill({ headers, json: { commits: [
            { id: latest, parents: [older], timestamp: 1700000020, subject: 'Updated document' },
            { id: older, parents: [], timestamp: 1700000010, subject: 'Original document' },
        ] } })
        if (operation === 'blob') return route.fulfill({ headers, contentType: 'application/octet-stream', body: 'Historical bytes\n' })
        if (offline) return route.fulfill({ status: 503, headers })
        return route.fulfill({ headers, json: { entries: url.searchParams.get('path') ? [
            { name: 'old file.txt', mode: '100644', kind: 'blob', hash },
        ] : [
            { name: 'docs', mode: '040000', kind: 'tree', hash },
            { name: 'external', mode: '160000', kind: 'commit', hash },
        ] } })
    })
    await page.goto('/projects/stesis')
    const toggle = page.locator('#head_menu')
    if (await toggle.getAttribute('open') === null) await toggle.locator(':scope > summary').click()
    await page.locator('.desk_side_tabs_drop > summary').filter({ hasText: /Version$/ }).click()
    const panel = page.locator('.desk_side_page[data-version-url]'), options = page.locator('.version_tools')
    await panel.locator('.desk_side_item_head').filter({ hasText: 'Original document' }).click()
    await options.getByRole('button', { name: 'Browse files at selected commit', exact: true }).click()
    const files = panel.locator('.version_files')
    await expect(files).toContainText('aaaaaaaa /')
    await expect(files.getByRole('link', { name: 'external', exact: true })).toHaveCount(0)
    offline = true
    await files.getByRole('link', { name: 'docs/', exact: true }).click()
    await expect(options.getByRole('status')).toContainText('unavailable')
    await expect(files.getByRole('link', { name: 'docs/', exact: true })).toBeVisible()
    offline = false
    await files.getByRole('link', { name: 'docs/', exact: true }).click()
    await expect(files).toContainText('aaaaaaaa /docs')
    await files.getByRole('link', { name: 'old file.txt', exact: true }).click()
    const editor = page.locator('.desk_wbox').last()
    await expect(page.locator('.desk_wbox_body_text_input').last()).toHaveValue('Historical bytes\n')
    await expect(editor.locator('.desk_wbox_head_path')).toHaveValue(new RegExp(`ref=${older}.*path=docs%2Fold\\+file.txt`))
    await options.getByRole('button', { name: 'Parent directory', exact: true }).click()
    await expect(files.getByRole('link', { name: 'docs/', exact: true })).toBeVisible()
    await options.getByRole('button', { name: 'Back to history', exact: true }).click()
    await expect(panel.locator('.version_entries')).toBeVisible()
    expect(calls.filter(call => ['tree', 'blob'].includes(call.operation)).every(call => call.ref === older && call.method === 'GET')).toBe(true)
    expect(calls.find(call => call.operation === 'blob')?.path).toBe('docs/old file.txt')
    await page.setViewportSize({ width: 390, height: 844 })
    if (await toggle.getAttribute('open') === null) await toggle.locator(':scope > summary').click()
    await expect(options.getByRole('button', { name: 'Browse files at selected commit', exact: true })).toBeVisible()
    await expect.poll(() => options.evaluate(toolbar => [...toolbar.querySelectorAll('button:not([hidden]), select')].every(control => {
        const bounds = control.getBoundingClientRect(), outer = toolbar.getBoundingClientRect()
        return bounds.left >= Math.max(0, outer.left) - 1 && bounds.right <= Math.min(innerWidth, outer.right) + 1
    }))).toBe(true)
    await page.screenshot({ path: '.cache/version-history-390.png' })
})
