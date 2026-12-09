<script>
    // A tooltip for the track under the mouse on the globe: its map and title, following the
    // mouse. The globe only says which track (when that changes); the position comes from
    // the page's own pointer events.
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import TrackMap from './track_map/TrackMap.svelte';

    let { iso = null } = $props();

    const event = $derived(iso ? eclipses.events[iso] : null);

    // Offset from the pointer, flipped to the pointer's other side near the screen's edges
    const OFFSET = 16;
    let pointer = $state({ x: 0, y: 0 });
    let tooltip = $state();
    const position = $derived.by(() => {
        const width = tooltip?.offsetWidth ?? 0;
        const height = tooltip?.offsetHeight ?? 0;
        const x = pointer.x + OFFSET + width > window.innerWidth ? pointer.x - OFFSET - width : pointer.x + OFFSET;
        const y = pointer.y + OFFSET + height > window.innerHeight ? pointer.y - OFFSET - height : pointer.y + OFFSET;
        return { x, y };
    });
</script>

<!-- Tracked all the time, so a tooltip appears in the right place -->
<svelte:window onpointermove={e => (pointer = { x: e.clientX, y: e.clientY })} />

{#if event}
    <div bind:this={tooltip} role="tooltip"
         style:transform="translate({position.x}px, {position.y}px)"
         class="pointer-events-none fixed top-0 left-0 z-20 space-y-2 rounded-base border border-surface-800
                bg-surface-950 p-2 shadow-lg">
        <TrackMap id={event.iso} width={160} height={80} label="" />
        <p class="text-sm text-surface-200">{eventTitle(event)}</p>
    </div>
{/if}
