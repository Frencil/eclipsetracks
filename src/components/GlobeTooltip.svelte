<script>
    // A tooltip for what's on the globe: a track (by iso), with its map and title, or any
    // other feature (an event's: { text, glyph }, glyph being EclipseGlyph's props, or null),
    // by its text (lines broken at newlines), beside its eclipse symbol. It follows the mouse (the globe only says what's
    // under it, when that changes; the position comes from the page's own pointer events),
    // or, given an anchor (client pixels, e.g. where a selected feature was clicked), stays
    // there; with an anchor of null, it's hidden. An anchored track's tooltip, given
    // `onExplore`, also has a button opening its event (onExplore hears its iso): it takes
    // the pointer, where other tooltips let it through to the globe.
    //
    // Without a mouse (see lib/layout.svelte.js), an anchored tooltip goes in the globe's top
    // left corner instead, CORNER_INSET in from the globe's top and the time range's column
    // up its left edge, and stays there however the anchor moves, even out of sight.
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import { layout } from '../lib/layout.svelte.js';
    import ActionButton from './ActionButton.svelte';
    import EclipseGlyph from './EclipseGlyph.svelte';
    import TrackMap from './track_map/TrackMap.svelte';

    let { iso = null, feature = null, anchor = undefined, onExplore = null } = $props();

    const event = $derived(iso ? eclipses.events[iso] : null);
    const cornered = $derived(layout.touch && anchor !== undefined);
    const shown = $derived((event || feature) && (cornered || anchor !== null));
    const explore = $derived(event && (cornered || anchor) && onExplore);

    // Offset from the pointer, below and right of it, flipped to its other side where it
    // would run past the screen's right edge, or the globe's bottom: the top of Cesium's
    // credits, or of the clock's controls (marked data-globe-bottom: see ClockControls), with
    // a margin, so it never covers them, or anything below the globe (the side panel's
    // footer, in the vertical layout). Never past the globe's top, or over the time range's
    // column, either.
    const OFFSET = 16;
    const MARGIN = 8;
    const CORNER_INSET = 12;
    let mouse = $state({ x: 0, y: 0 });
    // Its size, measured once it's shown, and again whenever its content changes it
    let width = $state(0);
    let height = $state(0);
    const position = $derived.by(() => {
        const globe = document.querySelector('.cesium-viewer')?.getBoundingClientRect();
        const left = document.querySelector('[data-time-range]')?.getBoundingClientRect().right ?? globe?.left ?? 0;
        if (cornered) {
            return { x: left + CORNER_INSET, y: (globe?.top ?? 0) + CORNER_INSET };
        }
        const pointer = anchor ?? mouse;
        const below = [...document.querySelectorAll('.cesium-viewer-bottom, [data-globe-bottom]')]
            .map(element => element.getBoundingClientRect().top);
        const top = (globe?.top ?? 0) + MARGIN;
        const bottom = Math.min(globe?.bottom ?? window.innerHeight, ...below) - MARGIN;
        const x = pointer.x + OFFSET + width > window.innerWidth ? pointer.x - OFFSET - width : pointer.x + OFFSET;
        const y = pointer.y + OFFSET + height > bottom ? pointer.y - OFFSET - height : pointer.y + OFFSET;
        return { x: Math.max(left, x), y: Math.max(top, Math.min(y, bottom - height)) };
    });
</script>

<!-- Tracked all the time, so a tooltip appears in the right place -->
<svelte:window onpointermove={e => (mouse = { x: e.clientX, y: e.clientY })} />

{#if shown}
    <div bind:offsetWidth={width} bind:offsetHeight={height} role="tooltip"
         style:transform="translate({position.x}px, {position.y}px)"
         class="{explore ? '' : 'pointer-events-none'} fixed top-0 left-0 z-20 rounded-base border border-surface-800
                bg-surface-950 p-2 shadow-lg">
        {#if event}
            <div class="flex flex-col items-center gap-2 text-center">
                <TrackMap id={event.iso} width={160} height={80} label="" />
                <p class="text-sm text-surface-200">{eventTitle(event)}</p>
                {#if explore}
                    <ActionButton small onclick={() => onExplore(event.iso)}>Explore Track</ActionButton>
                {/if}
            </div>
        {:else}
            <div class="flex items-center gap-3">
                {#if feature.glyph}
                    <EclipseGlyph {...feature.glyph} />
                {/if}
                <p class="text-sm whitespace-pre-line text-surface-200">{feature.text}</p>
            </div>
        {/if}
    </div>
{/if}
