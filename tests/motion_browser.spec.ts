import { test, expect } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { motion_fixture } from './motion/fixture.ts'
import { profile_motion } from './motion/profile.ts'

test('actual hover keyframes replay with only boundary-level layout and paint across themes and viewports', async ({ page, browser }) => {
    test.setTimeout(120000)
    const result = await profile_motion(page, motion_fixture('dist'))
    writeFileSync('.cache/motion-browser-windows.json', JSON.stringify({ platform: process.platform, arch: process.arch, browser: browser.version(), method: 'Replay actual authored hover keyframes in alternating one-second loops; Memory controls without motion stay static. Four-millisecond gaps separate paint bursts.', limitations: 'Retained DOM and CSS with fallback fonts; unrelated CSS, media, application scripts, shader scenes and network are frozen or excluded. Narrow viewport is emulation, not a physical phone.', ...result }, null, 2))
    expect(result.control_layouts).toBeGreaterThan(1)
    for (const sample of result.samples) {
        expect(sample.layouts, JSON.stringify(sample)).toBeLessThanOrEqual(1)
        expect(sample.paint_batches, JSON.stringify(sample)).toBeLessThanOrEqual(2)
    }
})
