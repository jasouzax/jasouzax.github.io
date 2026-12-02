/* Repeatable retained-DOM/CSS profiling. It isolates CSS motion from shader scenes, network and application startup. */
import type { Page } from "playwright"
export type Motion_Fixture = { html: string, css: string, themes: string[] }
export type Motion_Sample = { theme: string, mode: string, width: number, properties: string[], motion_ms: number, layouts: number, trace_layouts: number, paints: number, paint_batches: number, style_updates: number, measured_ms: number, layer_reasons: string[] }

export async function profile_motion(page: Page, fixture: Motion_Fixture): Promise<{ samples: Motion_Sample[], control_layouts: number }> {
    const samples: Motion_Sample[] = []
    await page.route("**/*", route => route.abort()) // This fixture has no network dependencies or credentials.
    await page.emulateMedia({ reducedMotion: "no-preference" })
    const client = await page.context().newCDPSession(page)
    await client.send("Performance.enable")
    await client.send("DOM.enable"); await client.send("CSS.enable"); await client.send("LayerTree.enable")
    let layers: { layerId: string, backendNodeId?: number }[] = []
    client.on("LayerTree.layerTreeDidChange", event => { layers = event.layers ?? [] })
    const metrics = async () => Object.fromEntries((await client.send("Performance.getMetrics")).metrics.map(item => [item.name, item.value]))
    let control_layouts = 0
    for (const theme of fixture.themes) for (const mode of ["light", "dark"]) for (const width of [1440, 390]) {
        await page.bringToFront()
        await page.goto('about:blank')
        await page.setViewportSize({ width, height: 1000 })
        await page.setContent(fixture.html)
        await page.addStyleTag({ content: fixture.css + '\n*,*::before,*::after{animation:none!important}' })
        await page.evaluate(({ theme, mode }) => {
            const root = document.documentElement
            for (const name of ['data-skeleton','data-background-wait','data-signature-intro','data-spa']) root.removeAttribute(name)
            root.dataset.theme = theme; root.dataset.mode = mode; root.classList.add('theme_ready')
            document.getElementById('loading_overlay')?.remove()
            for (const media of document.querySelectorAll<HTMLMediaElement>('video,audio')) { media.pause(); media.removeAttribute('src'); media.querySelectorAll('source').forEach(source => source.remove()); media.load() }
            for (const animation of document.getAnimations()) animation.cancel()
        }, { theme, mode })
        await page.evaluate(() => document.fonts.ready)
        const target = page.locator('.landing_btn, .landing_actions .btn').first()
        if (!await target.isVisible()) throw Error(`No visible landing control in ${theme}`)
        await target.scrollIntoViewIfNeeded()
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); document.documentElement.style.scrollBehavior = 'auto'; document.body.style.scrollBehavior = 'auto' })
        await page.waitForTimeout(700)
        await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
        const { root } = await client.send("DOM.getDocument")
        const { nodeId } = await client.send("DOM.querySelector", { nodeId: root.nodeId, selector: '.landing_btn, .landing_actions .btn' })
        const { node } = await client.send("DOM.describeNode", { nodeId })
        await client.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] })
        const properties = await target.evaluate(element => {
            const properties = new Set<string>()
            for (const animation of document.getAnimations()) {
                if (animation.effect instanceof KeyframeEffect && animation.effect.target !== element) { animation.pause(); animation.currentTime = 0 }
            }
            for (const animation of element.getAnimations()) {
                if (!animation.effect || !(animation.effect instanceof KeyframeEffect)) continue
                for (const frame of animation.effect.getKeyframes()) for (const property of Object.keys(frame)) if (!['offset','computedOffset','easing','composite'].includes(property)) properties.add(property)
                const frames = animation.effect.getKeyframes()
                animation.cancel()
                const replay = element.animate(frames, { duration: 1000, iterations: Infinity, direction: 'alternate' })
                replay.startTime = document.timeline.currentTime as number
            }
            return [...properties].sort()
        })
        if (!properties.length && theme === 'default') throw Error(`The ${theme} hover did not start an animation`)
        if (properties.some(property => !['opacity','transform','translate','rotate','scale'].includes(property))) throw Error(`Non-compositor hover properties: ${properties.join(', ')}`)
        const events: { name: string, ts: number, args?: unknown }[] = []
        client.on("Tracing.dataCollected", collect)
        function collect(event: { value: unknown[] }) {
            for (const value of event.value) {
                const entry = value as { name?: unknown, ts?: unknown, args?: unknown }
                if (typeof entry?.name === 'string' && typeof entry.ts === 'number') events.push({ name: entry.name, ts: entry.ts, args: entry.args })
            }
        }
        await client.send("Tracing.start", { categories: "devtools.timeline", transferMode: "ReportEvents" })
        await page.waitForTimeout(250) // Exclude trace-start invalidation, state-change paint and initial layer promotion.
        const motion_before = await target.evaluate(element => element.getAnimations().filter(animation => animation.playState === 'running').map(animation => Number(animation.currentTime)))
        const before = await metrics()
        await page.waitForTimeout(400)
        const after = await metrics()
        const motion_after = await target.evaluate(element => element.getAnimations().filter(animation => animation.playState === 'running').map(animation => Number(animation.currentTime)))
        const motion_ms = properties.length ? Math.max(0, ...motion_after.map((time, index) => time - (motion_before[index] ?? time))) : 0
        if (properties.length && motion_ms < 100) throw Error('The authored keyframe replay did not advance during measurement: ' + JSON.stringify({ theme, mode, width, motion_before, motion_after, animations: await target.evaluate(element => element.getAnimations().map(animation => ({ state: animation.playState, time: animation.currentTime, frames: animation.effect instanceof KeyframeEffect ? animation.effect.getKeyframes() : [] }))) }))
        const complete = new Promise<void>(done => client.once("Tracing.tracingComplete", () => done()))
        await client.send("Tracing.end"); await complete
        client.off("Tracing.dataCollected", collect)
        const active = events.filter(event => event.ts >= before.Timestamp * 1e6 && event.ts <= after.Timestamp * 1e6)
        const paints = active.filter(event => event.name === 'Paint').sort((a, b) => a.ts - b.ts)
        let paint_batches = 0, last_paint = -Infinity
        for (const paint of paints) { if (paint.ts - last_paint > 4000) paint_batches++; last_paint = paint.ts }
        const layer_reasons: string[] = []
        for (const layer of layers.filter(layer => layer.backendNodeId === node.backendNodeId)) {
            try { layer_reasons.push(...(await client.send("LayerTree.compositingReasons", { layerId: layer.layerId })).compositingReasons) } catch { /* layer can retire once its animation ends */ }
        }
        if (properties.length && !layer_reasons.length) for (const layer of layers) {
            try { layer_reasons.push(...(await client.send("LayerTree.compositingReasons", { layerId: layer.layerId })).compositingReasons.filter(reason => /active accelerated .*animation|active accelerated .*transition/i.test(reason))) } catch { /* layers may retire */ }
        }
        samples.push({ theme, mode, width, properties, motion_ms, layouts: after.LayoutCount - before.LayoutCount, trace_layouts: active.filter(event => event.name === 'Layout').length, paints: paints.length, paint_batches, style_updates: after.RecalcStyleCount - before.RecalcStyleCount, measured_ms: (after.Timestamp - before.Timestamp) * 1000, layer_reasons })
        if (!control_layouts) {
            await client.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] })
            await page.evaluate(() => {
                const control = document.createElement('div')
                control.id = 'motion-width-control'
                control.style.cssText = 'position:fixed;left:0;top:0;width:120px;height:10px;background:black;min-width:0;max-width:none;'
                document.body.append(control)
                control.animate([{ width: '120px' }, { width: '240px' }], { duration: 1200, iterations: Infinity })
            })
            const start = await metrics()
            await page.evaluate(async () => { for (let frame = 0; frame < 30; frame++) { await new Promise<void>(done => requestAnimationFrame(() => done())); document.getElementById('motion-width-control')!.getBoundingClientRect() } })
            const end = await metrics()
            control_layouts = end.LayoutCount - start.LayoutCount
            if (control_layouts < 2) throw Error('The width-animation control failed to detect repeated layout: ' + JSON.stringify({ start, end, control: await page.locator('#motion-width-control').evaluate(element => ({ width: getComputedStyle(element).width, animations: element.getAnimations().map(animation => ({ state: animation.playState, time: animation.currentTime })), visibility: document.visibilityState })) }))
        }
    }
    await client.detach()
    return { samples, control_layouts }
}
