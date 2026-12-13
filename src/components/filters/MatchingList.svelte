<script>
    // The events matching the filters, in date order, each a full-width button opening its
    // event (`onOpen(iso)`): its track's map (the size of the event page's previous and next
    // buttons' maps, beside the globe), then its type and date. A map's only drawn once its
    // row's been scrolled near (so a long list doesn't load every track at once). A row's
    // track is highlighted on the globe while it's hovered.
    import { ucwords } from '../../lib/eclipses.svelte.js';
    import { filters } from '../../lib/filters.svelte.js';
    import { setListedTrack } from '../../lib/globe.js';
    import TrackMap from '../track_map/TrackMap.svelte';

    let { onOpen } = $props();

    // Unhovered when the list goes (closed, or opening an event)
    $effect(() => () => setListedTrack(null));

    const MAP_WIDTH = 140;
    const MAP_HEIGHT = MAP_WIDTH / 2;

    // Set `seen` on a row once it's within a screen of being in view
    let seen = $state(new Set());
    function whenNear(node, iso) {
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) {
                seen = new Set(seen).add(iso);
                observer.disconnect();
            }
        }, { rootMargin: '100% 0px' });
        observer.observe(node);
        return { destroy: () => observer.disconnect() };
    }
</script>

<ul class="divide-y divide-surface-800">
    {#each filters.matching as event (event.iso)}
        <li use:whenNear={event.iso}>
            <button type="button" onclick={() => onOpen?.(event.iso)}
                    onpointerenter={() => setListedTrack(event.iso)}
                    onpointerleave={() => setListedTrack(null)}
                    aria-label="{ucwords(event.type)} eclipse, {event.date_string}"
                    class="hover-accent flex w-full items-center gap-4 bg-surface-950 px-4 py-3 text-left hover:bg-surface-900">
                <span class="shrink-0" style:width="{MAP_WIDTH}px" style:height="{MAP_HEIGHT}px">
                    {#if seen.has(event.iso)}
                        <TrackMap id={event.iso} width={MAP_WIDTH} height={MAP_HEIGHT} label="" />
                    {/if}
                </span>
                <span class="leading-snug">
                    <span class="block text-sm font-semibold text-surface-200">{ucwords(event.type)}</span>
                    <span class="block text-sm text-surface-400">{event.date_string}</span>
                </span>
            </button>
        </li>
    {/each}
</ul>
