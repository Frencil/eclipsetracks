<script>
    import banner1x from './banner-320x65.jpg';
    import banner2x from './banner-640x130.jpg';
    import banner4x from './banner-1280x260.jpg';
    import { onMount, untrack } from 'svelte';
    import { cubicOut } from 'svelte/easing';
    import { fly } from 'svelte/transition';
    import { createGlobe, setLayerVisible, showEvent, showTracks, viewHash } from './lib/globe.js';
    import { LAYERS, layerVisibility } from './lib/layers.svelte.js';
    import { eclipses, ucwords } from './lib/eclipses.svelte.js';
    import { filters } from './lib/filters.svelte.js';
    import { navigation } from './lib/navigation.svelte.js';
    import PageTabs from './components/PageTabs.svelte';
    import SidePanel from './components/SidePanel.svelte';
    import StatusTab from './components/StatusTab.svelte';
    import GlobeTooltip from './components/GlobeTooltip.svelte';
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

    // Whether the globe is still loading or drawing Find Eclipse Tracks' tracks, or an event's
    // layers (each mode reports its own)
    let renderingTracks = $state(false);
    let loadingEvent = $state(false);

    // For placing the status tab (see below): the title's height, where the side panel's own
    // tab ends (SidePanel's top-3 and size-10), and whether the screen is too narrow for
    // that tab to hang outside the expanded panel (SidePanel's max-[22.5rem])
    let titleHeight = $state(0);
    const PANEL_TAB_BOTTOM = 12 + 40;
    const narrowQuery = window.matchMedia('(width < 22.5rem)');
    let narrowScreen = $state(narrowQuery.matches);

    // What the globe shows follows the page. On Find Eclipse Tracks: every matching event's
    // track, kept in step with the filters (the globe applies changes once a frame, however
    // many come in between, so there's no need to debounce them); clicking one opens its
    // event.
    //
    // On an event's page: that event. The camera flies to it when it's the first, or picked
    // on its page (Previous/Next), but not when it was picked from the tracks on the globe,
    // or is the one already shown. Whenever it changes, it's also recorded in the URL and
    // logged in Piwik. The first event keeps any camera/clock hash the page was opened with
    // (the globe applies it). The one already shown keeps its view's. New ones drop the
    // previous event's, and the globe writes theirs once they've loaded (and the camera has
    // flown to them, if it does).
    let firstEvent = true;
    let lastPage = navigation.page;
    $effect(() => {
        const fromPage = lastPage;
        lastPage = navigation.page;
        if (navigation.page === 'find') {
            const events = filters.matching;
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
            const reshown = showEvent(event, {
                flyTo: fromPage !== 'find',
                onHover: label => (hoveredFeature = label),
                onSelect: label => (selectedFeature = label),
                onSelectedMove: position => (selectedAnchor = position),
                onBusy: busy => (loadingEvent = busy),
            });
            window.history.pushState(
                event.iso,
                'EclipseTracks.org | ' + event.date_string + ' ' + ucwords(event.type) + ' Solar Eclipse',
                '?show=' + event.iso + (firstEvent ? document.location.hash : reshown ? viewHash() : '')
            );
            firstEvent = false;
            window._paq?.push(['trackPageView', '[Eclipse ISO] ' + event.iso]);
        });
    });

    // What's under the mouse on the globe, for its tooltip: on Find Eclipse Tracks, a track
    // (its event's iso); on an event's page, one of the event's features (its description:
    // { text, glyph }, see GlobeTooltip)
    let hoveredIso = $state(null);
    let hoveredFeature = $state.raw(null);
    // The feature selected (clicked) on an event's page: its description, and where its
    // tooltip stays (on the page, following the feature as it and the camera move; null
    // while it's out of sight)
    let selectedFeature = $state.raw(null);
    let selectedAnchor = $state.raw(null);

    // A track clicked on the globe opens its event's page
    function openEvent(iso) {
        eclipses.select(iso);
        navigation.go('event');
    }

    // The title's banner, at the scale for the screen's pixel density (the panel is at most
    // 20rem, 320px, wide), dimmed a little for the title over it
    const BANNER_DIM = 'rgb(0 0 0 / 0.35)';
    const BANNER = `linear-gradient(${BANNER_DIM}, ${BANNER_DIM}), image-set(url("${banner1x}") 1x, url("${banner2x}") 2x, url("${banner4x}") 4x)`;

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
        <!-- The banner, filling the panel's width at its own proportions, with the title
             over it, lifted off it by a drop shadow. Where the panel's own tab hangs
             inside the panel (SidePanel's max-[22.5rem]), over the banner's right end, the
             title keeps clear of it on both sides, and is smaller to fit. -->
        <h1 bind:offsetHeight={titleHeight}
            class="h4 flex aspect-[64/13] items-center justify-center border-b border-surface-800 bg-cover bg-center px-4 whitespace-nowrap text-[1.75rem]! text-shadow-lg/80! max-[22.5rem]:px-14 max-[22.5rem]:text-xl!"
            style:background-image={BANNER}>EclipseTracks.org</h1>

        <!-- The tabs stay put while the page below them swipes. While the globe draws Find
             Eclipse Tracks' tracks, or loads an event's layers, a status tab hangs off them: beside the tabs, or, where
             the panel's own tab hangs inside the panel, as far below them as they are below
             that tab. -->
        <div class="relative">
            <PageTabs />
            {#if navigation.page === 'find' && renderingTracks}
                <StatusTab status="Rendering Tracks..." inside={panelExpanded && narrowScreen}
                           gap={titleHeight - PANEL_TAB_BOTTOM} />
            {:else if navigation.page === 'event' && loadingEvent}
                <StatusTab status="Loading Eclipse..." inside={panelExpanded && narrowScreen}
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

        <!-- Like the title, stays put whatever the page. Darker than the rest of the panel,
             its links included (Skeleton's anchor colours). -->
        <footer class="space-y-1 border-t border-surface-800 px-3 py-1.5 text-center text-[0.6875rem] text-surface-600
                       [--typo-anchor--color-dark:var(--color-primary-800)] [--typo-anchor--color-light:var(--color-primary-800)]">
            <p>© {new Date().getFullYear()} <a class="anchor" href="https://github.com/Frencil/eclipsetracks" target="_blank" rel="noopener">EclipseTracks.org</a> · Built by <a class="anchor" href="https://www.frencil.com/" target="_blank" rel="noopener">Christoph Clark</a></p>
            <p>Data from <a class="anchor" href="http://eclipse.gsfc.nasa.gov/solar.html" target="_blank" rel="noopener">Fred Espenak, NASA's GSFC</a></p>
        </footer>
    </div>
</SidePanel>

<!-- The globe fills the screen, less the expanded panel where there's room for both. On
     narrower screens the expanded panel overlays the globe instead. The globe resizes at
     once rather than animating with the panel, so Cesium resizes once per toggle. -->
<div bind:this={cesiumContainer}
     class="absolute inset-y-0 right-0 left-0 {panelExpanded ? 'sm:left-80' : ''}"></div>

<GlobeTooltip iso={navigation.page === 'find' ? hoveredIso : null}
              feature={navigation.page === 'find' ? null : hoveredFeature} />
<GlobeTooltip feature={navigation.page === 'find' ? null : selectedFeature} anchor={selectedAnchor} />

