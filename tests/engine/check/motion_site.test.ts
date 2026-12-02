import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build_site } from '../../../engine/build/build.ts'
import { motion_report } from '../../../engine/check/motion.ts'

test('every authored theme and the skeleton avoid continuous layout and keep only reviewed reveal paint', { timeout: 120000 }, async () => {
    const result = await build_site({ root: process.cwd(), out: 'dist', mode: 'production', force: false, only_check: true, build_date: new Date('2026-12-03') })
    const rows = motion_report(result.report_files!)
    assert(rows.some(row => row.category === 'compositor candidate'))
    assert(rows.some(row => row.file === 'inline/loading.css'))
    for (const theme of result.model.themes.filter(theme => theme.attrs.name)) assert(rows.some(row => row.file.startsWith(`assets/themes/${theme.attrs.name}/`)), theme.attrs.name)
    assert.deepEqual(rows.filter(row => row.category === 'layout' || row.category === 'dynamic/unresolved'), [])
    const paint = rows.filter(row => row.category === 'paint')
    assert(paint.length > 0)
    assert.deepEqual(paint.filter(row => row.file !== 'inline/loading.css' || !(row.property === 'clip-path' && /^@keyframes role_type_\d+ /.test(row.selector) || row.property === 'mask-position' && /^@keyframes spa_wipe /.test(row.selector))), [])
})
