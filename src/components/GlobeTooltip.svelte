<script>
    // A tooltip for what's on the globe: a track (by iso), with its map and title, or any
    // other feature (an event's: { text, glyph }, glyph being EclipseGlyph's props, or null),
    // by its text (lines broken at newlines), beside its eclipse symbol. It follows the mouse (the globe only says what's
    // under it, when that changes; the position comes from the page's own pointer events),
    // or, given an anchor (client pixels, e.g. where a selected feature was clicked), stays
    // there; with an anchor of null, it's hidden.
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import EclipseGlyph from './EclipseGlyph.svelte';
    import TrackMap from './track_map/TrackMap.svelte';

    let { iso = null, feature = null, anchor = undefined } = $props();

    const event = $derived(iso ? eclipses.events[iso] : null);

    // Offset from the pointer, flipped to the pointer's other side near the screen's edges
    const OFFSET = 16;
    let mouse = $state({ x: 0, y: 0 });
    let tooltip = $state();
    const position = $derived.by(() => {
        const pointer = anchor ?? mouse;
        const width = tooltip?.offsetWidth ?? 0;
        const height = tooltip?.offsetHeight ?? 0;
        const x = pointer.x + OFFSET + width > window.innerWidth ? pointer.x - OFFSET - width : pointer.x + OFFSET;
        const y = pointer.y + OFFSET + height > window.innerHeight ? pointer.y - OFFSET - height : pointer.y + OFFSET;
        return { x, y };
    });
</script>

<!-- Tracked all the time, so a tooltip appears in the right place -->
<svelte:window onpointermove={e => (mouse = { x: e.clientX, y: e.clientY })} />

{#if (event || feature) && anchor !== null}
    <div bind:this={tooltip} role="tooltip"
         style:transform="translate({position.x}px, {position.y}px)"
         class="pointer-events-none fixed top-0 left-0 z-20 space-y-2 rounded-base border border-surface-800
                bg-surface-950 p-2 shadow-lg">
        {#if event}
            <TrackMap id={event.iso} width={160} height={80} label="" />
            <p class="text-sm text-surface-200">{eventTitle(event)}</p>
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
