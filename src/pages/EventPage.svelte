<script>
    // The selected event: its track map, its layers on the globe, and previous/next. Beside
    // the globe, the panel's a fixed width; in the vertical layout, everything scales to the
    // screen's width (the map keeps its proportions), and a button below the layers' toggles
    // shows the event on the globe (`onShowGlobe` collapses the panel).
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import { layout } from '../lib/layout.svelte.js';
    import EventNav from '../components/EventNav.svelte';
    import GlobeButton from '../components/GlobeButton.svelte';
    import LayerToggles from '../components/LayerToggles.svelte';
    import TrackMap from '../components/track_map/TrackMap.svelte';

    let { onShowGlobe } = $props();

    // The map's width: its section's, measured in the vertical layout (none until then)
    let measuredWidth = $state(0);
    const mapWidth = $derived(layout.vertical ? measuredWidth : 280);
</script>

<div class="flex min-h-full flex-col">
    {#if eclipses.selected}
        {@const event = eclipses.selected}
        <h2 class="h5 px-4 pt-3 text-center">{eventTitle(event)}</h2>
        <section class="mx-4 mt-3 {layout.vertical ? '' : 'w-[280px]'}" bind:clientWidth={measuredWidth}>
            {#if mapWidth}
                <TrackMap id={event.iso} width={mapWidth} height={Math.round(mapWidth / 2)} />
            {/if}
        </section>
        <section class="mx-4 mt-4 {layout.vertical ? '' : 'w-[280px]'}">
            <LayerToggles {event} />
        </section>
        <GlobeButton onclick={onShowGlobe}>Explore Track on Globe</GlobeButton>

        <!-- Previous / next, at the bottom of the column -->
        <div class="mt-auto pt-4">
            <EventNav />
        </div>
    {/if}
</div>
