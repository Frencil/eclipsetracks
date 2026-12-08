<script>
    import { onMount, untrack } from 'svelte';
    import { createGlobe, setLayerVisible, showEvent } from './lib/globe.js';
    import { LAYERS, layerVisibility } from './lib/layers.svelte.js';
    import { eclipses, ucwords } from './lib/eclipses.svelte.js';
    import EventNav from './components/EventNav.svelte';
    import LayerToggles from './components/LayerToggles.svelte';
    import SidePanel from './components/SidePanel.svelte';
    import TrackMap from './components/track_map/TrackMap.svelte';

    let cesiumContainer;

    // The panel starts expanded only when the screen has room for it beside the globe: at
    // least twice the panel's width (40rem, Tailwind's `sm` breakpoint). Crossing that width
    // (e.g. rotating a phone) applies the default again.
    const roomForPanel = window.matchMedia('(min-width: 40rem)');
    let panelExpanded = $state(roomForPanel.matches);

    onMount(() => {
        const destroyGlobe = createGlobe(cesiumContainer);
        eclipses.load().catch(err => console.error(err));

        const onRoomChange = event => (panelExpanded = event.matches);
        roomForPanel.addEventListener('change', onRoomChange);

        return () => {
            roomForPanel.removeEventListener('change', onRoomChange);
            destroyGlobe();
        };
    });

    // Whenever the selected event changes: show it on the globe, record it in the URL, and log
    // it in Piwik. The first event keeps any camera/clock hash the page was opened with (the
    // globe applies it); later ones drop the previous event's, and the globe writes a new
    // one once it has flown to the event.
    let firstEvent = true;
    $effect(() => {
        const event = eclipses.selected;
        if (!event) { return; }
        untrack(() => {
            showEvent(event);
            window.history.pushState(
                event.iso,
                'EclipseTracks.org | ' + event.date_string + ' ' + ucwords(event.type) + ' Solar Eclipse',
                '?show=' + event.iso + (firstEvent ? document.location.hash : '')
            );
            firstEvent = false;
            window._paq?.push(['trackPageView', '[Eclipse ISO] ' + event.iso]);
        });
    });

    // Keep the globe's layers in step with their toggles
    $effect(() => {
        for (const { name, planned } of LAYERS) {
            if (!planned) { setLayerVisible(name, layerVisibility[name]); }
        }
    });
</script>

<SidePanel bind:expanded={panelExpanded}>
    <div class="flex min-h-full flex-col">
        <h1 class="h4 p-4 pr-14">EclipseTracks</h1>

        {#if eclipses.selected}
            {@const event = eclipses.selected}
            <section class="w-[280px] mx-4 space-y-3">
                <p class="text-sm text-surface-300">{event.date_string} · {ucwords(event.type)}</p>
                <TrackMap id={event.iso} width={280} height={140} />
                <LayerToggles {event} />
            </section>

            <!-- Previous / next, at the bottom of the column -->
            <div class="mt-auto pt-4">
                <EventNav />
            </div>
        {/if}
    </div>
</SidePanel>

<!-- The globe fills the screen, less the expanded panel where there's room for both. On
     narrower screens the expanded panel overlays the globe instead. The globe resizes at
     once rather than animating with the panel, so Cesium resizes once per toggle. -->
<div bind:this={cesiumContainer}
     class="absolute inset-y-0 right-0 left-0 {panelExpanded ? 'sm:left-80' : ''}"></div>
