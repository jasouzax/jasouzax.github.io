// Animate only the existing decoration slots; theme switching owns their DOM.
let current = null;

export function mount(layer) {
    current?.dispose();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const forced = matchMedia('(forced-colors: active)');
    const bubbles = [7, 8, 9].map(index => layer.querySelector(`.background_entity_${String(index).padStart(2, '0')}`));
    const starts = [.17, .31, .66], speeds = [13, 19, 16];
    let frame = 0, paused = false, disposed = false, elapsed = 0, last = 0;
    const still = () => reduced.matches || forced.matches;
    const scroll = () => {
        const offset = still() ? 0 : Math.max(0, window.scrollY);
        layer.style.setProperty('--fresh-city-shift', `${-Math.min(offset * .24, innerWidth * .34)}px`);
        layer.style.setProperty('--fresh-wave-shift', `${-offset * .36}px`);
        layer.style.setProperty('--fresh-globe-rise', `${-Math.min(offset * .17, innerHeight * .55)}px`);
    };
    const draw = () => {
        const offset = still() ? 0 : Math.max(0, window.scrollY) * .42;
        bubbles.forEach((bubble, index) => {
            if (!bubble) return;
            const size = bubble.getBoundingClientRect().height;
            const range = innerHeight + size * 2;
            const distance = starts[index] * innerHeight - elapsed * speeds[index] - offset;
            // Wrap outside both viewport edges, so scroll and time never produce a visible jump.
            const y = ((distance + size * 2) % range + range) % range - size * 2;
            const x = still() ? 0 : Math.sin(elapsed * .23 + index * 2) * (12 + index * 5);
            bubble.style.translate = `${x}px ${y}px`;
        });
    };
    const tick = now => {
        frame = 0;
        if (disposed || paused || document.hidden || still()) { last = 0; return; }
        if (last) elapsed += Math.min((now - last) / 1000, .1);
        last = now;
        draw();
        frame = requestAnimationFrame(tick);
    };
    const sync = () => {
        cancelAnimationFrame(frame); frame = 0; last = 0;
        layer.style.setProperty('--fresh-play-state', paused || document.hidden ? 'paused' : 'running');
        scroll(); draw();
        if (!disposed && !paused && !document.hidden && !still()) frame = requestAnimationFrame(tick);
    };
    const onScroll = () => { scroll(); if (!frame) draw(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', sync, { passive: true });
    document.addEventListener('visibilitychange', sync);
    reduced.addEventListener('change', sync);
    forced.addEventListener('change', sync);
    const handle = {
        async fade_in() { handle.resume(); },
        async fade_out() {},
        pause() { paused = true; sync(); },
        resume() { paused = false; sync(); },
        dispose() {
            if (disposed) return;
            disposed = true;
            cancelAnimationFrame(frame);
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', sync);
            document.removeEventListener('visibilitychange', sync);
            reduced.removeEventListener('change', sync);
            forced.removeEventListener('change', sync);
            layer.style.removeProperty('--fresh-city-shift');
            layer.style.removeProperty('--fresh-globe-rise');
            layer.style.removeProperty('--fresh-wave-shift');
            layer.style.removeProperty('--fresh-play-state');
            bubbles.forEach(bubble => bubble?.style.removeProperty('translate'));
            if (current === handle) current = null;
        },
    };
    current = handle;
    sync();
    return handle;
}

function initialMount() {
    if (document.documentElement.dataset.theme !== 'fresh') return;
    const layer = document.querySelector('#theme_background .background');
    if (layer && !current) mount(layer);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialMount, { once: true });
else initialMount();
