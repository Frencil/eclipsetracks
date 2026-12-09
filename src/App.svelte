<script>
    import { onMount, untrack } from 'svelte';
    import { cubicOut } from 'svelte/easing';
    import { fly } from 'svelte/transition';
    import { createGlobe, setLayerVisible, showEvent, showTracks } from './lib/globe.js';
    import { LAYERS, layerVisibility } from './lib/layers.svelte.js';
    import { eclipses, ucwords } from './lib/eclipses.svelte.js';
    import { filters } from './lib/filters.svelte.js';
    import { navigation } from './lib/navigation.svelte.js';
    import PageTabs from './components/PageTabs.svelte';
    import SidePanel from './components/SidePanel.svelte';
    import StatusTab from './components/StatusTab.svelte';
    import TrackTooltip from './components/TrackTooltip.svelte';
    import EventPage from './pages/EventPage.svelte';
    import FindPage from './pages/FindPage.svelte';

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
        const onNarrowChange = event => (narrowScreen = event.matches);
        narrowQuery.addEventListener('change', onNarrowChange);

        return () => {
            roomForPanel.removeEventListener('change', onRoomChange);
            narrowQuery.removeEventListener('change', onNarrowChange);
            destroyGlobe();
        };
    });

    // The globe follows the filters 400ms after they last changed, so a burst of changes
    // (typing a year, dragging a handle, checking several boxes) draws its tracks once. The
    // panel follows them at once.
    const FILTER_DEBOUNCE = 400;
    let appliedMatching = $state.raw(filters.matching);
    $effect(() => {
        const matching = filters.matching;
        const timer = setTimeout(() => (appliedMatching = matching), FILTER_DEBOUNCE);
        return () => clearTimeout(timer);
    });

    // Whether the globe is still loading or drawing Find Eclipse Tracks' tracks
    let renderingTracks = $state(false);

    // For placing the status tab (see below): the title's height, where the side panel's own
    // tab ends (SidePanel's top-3 and size-10), and whether the screen is too narrow for
    // that tab to hang outside the expanded panel (SidePanel's max-[22.5rem])
    let titleHeight = $state(0);
    const PANEL_TAB_BOTTOM = 12 + 40;
    const narrowQuery = window.matchMedia('(width < 22.5rem)');
    let narrowScreen = $state(narrowQuery.matches);

    // What the globe shows follows the page. On Find Eclipse Tracks: every matching event's
    // track, kept in step with the filters (debounced, above); clicking one opens its event.
    //
    // On an event's page: that event. Whenever it changes, it's also recorded in the URL and
    // logged in Piwik. The first event keeps any camera/clock hash the page was opened with
    // (the globe applies it); later ones drop the previous event's, and the globe writes a
    // new one once it has flown to the event.
    let firstEvent = true;
    $effect(() => {
        if (navigation.page === 'find') {
            const events = appliedMatching;
            untrack(() => showTracks(events, {
                onSelect: openEvent,
                onHover: iso => (hoveredIso = iso),
                onBusy: busy => (renderingTracks = busy),
            }));
            return;
        }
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

    // The track under the mouse on Find Eclipse Tracks' globe, for its tooltip
    let hoveredIso = $state(null);

    // A track clicked on the globe opens its event's page
    function openEvent(iso) {
        eclipses.select(iso);
        navigation.go('event');
    }

    // Pages swipe sideways: deeper pages come in from the right, and back toward the root
    // from the left
    const swipe = sign => ({ x: sign * 320 * navigation.direction, opacity: 1, duration: 250, easing: cubicOut });

    // Keep the globe's layers in step with their toggles
    $effect(() => {
        for (const { name, planned } of LAYERS) {
            if (!planned) { setLayerVisible(name, layerVisibility[name]); }
        }
    });
</script>

<SidePanel bind:expanded={panelExpanded}>
    <div class="flex h-full flex-col">
        <h1 bind:offsetHeight={titleHeight} class="h4 border-b border-surface-800 p-4 pr-14">EclipseTracks</h1>

        <!-- The tabs stay put while the page below them swipes. While the globe draws Find
             Eclipse Tracks' tracks, a status tab hangs off them: beside the tabs, or, where
             the panel's own tab hangs inside the panel, as far below them as they are below
             that tab. -->
        <div class="relative">
            <PageTabs />
            {#if navigation.page === 'find' && renderingTracks}
                <StatusTab status="Rendering Tracks..." inside={panelExpanded && narrowScreen}
                           gap={titleHeight - PANEL_TAB_BOTTOM} />
            {/if}
        </div>

        <!-- The current page, under the tabs. Pages share one grid cell, so the old and
             new pages overlap while they swipe past each other. -->
        <div class="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden">
            {#key navigation.page}
                <div class="col-start-1 row-start-1 overflow-y-auto bg-surface-950"
                     in:fly={swipe(1)} out:fly={swipe(-1)}>
                    {#if navigation.page === 'find'}
                        <FindPage />
                    {:else}
                        <EventPage />
                    {/if}
                </div>
            {/key}
        </div>
    </div>
</SidePanel>

<!-- The globe fills the screen, less the expanded panel where there's room for both. On
     narrower screens the expanded panel overlays the globe instead. The globe resizes at
     once rather than animating with the panel, so Cesium resizes once per toggle. -->
<div bind:this={cesiumContainer}
     class="absolute inset-y-0 right-0 left-0 {panelExpanded ? 'sm:left-80' : ''}"></div>

<TrackTooltip iso={navigation.page === 'find' ? hoveredIso : null} />

