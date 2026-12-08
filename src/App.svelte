<script>
    import { onMount, untrack } from 'svelte';
    import { createGlobe, showEvent } from './lib/globe.js';
    import { eclipses, ucwords } from './lib/eclipses.svelte.js';
    import SidePanel from './components/SidePanel.svelte';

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

    // Whenever the selected event changes: show it on the globe, record it in the URL
    // (keeping any camera/clock hash), and log it in Piwik
    $effect(() => {
        const event = eclipses.selected;
        if (!event) { return; }
        untrack(() => {
            showEvent(event);
            window.history.pushState(
                event.iso,
                'EclipseTracks.org | ' + event.iso + ' ' + ucwords(event.type) + ' Solar Eclipse',
                '?show=' + event.iso + document.location.hash
            );
            window._paq?.push(['trackPageView', '[Eclipse ISO] ' + event.iso]);
        });
    });
</script>

<SidePanel bind:expanded={panelExpanded}>
    <h1 class="h4 p-4 pr-14">EclipseTracks</h1>
</SidePanel>

<!-- The globe fills the screen, less the expanded panel where there's room for both. On
     narrower screens the expanded panel overlays the globe instead. The globe resizes at
     once rather than animating with the panel, so Cesium resizes once per toggle. -->
<div bind:this={cesiumContainer}
     class="absolute inset-y-0 right-0 left-0 {panelExpanded ? 'sm:left-80' : ''}"></div>
