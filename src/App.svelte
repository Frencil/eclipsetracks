<script>
    import banner1x from './banner-320x65.jpg';
    import banner2x from './banner-640x130.jpg';
    import banner4x from './banner-1280x260.jpg';
    import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
    import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
    import { onMount, untrack } from 'svelte';
    import { cubicOut } from 'svelte/easing';
    import { fly } from 'svelte/transition';
    import { createGlobe, setGlobeCovered, setLayerVisible, showEvent, showTracks, viewHash } from './lib/globe.js';
    import { clockState } from './lib/clock.svelte.js';
    import { LAYERS, layerVisibility } from './lib/layers.svelte.js';
    import { eclipses, ucwords } from './lib/eclipses.svelte.js';
    import { filters } from './lib/filters.svelte.js';
    import { layout } from './lib/layout.svelte.js';
    import { navigation } from './lib/navigation.svelte.js';
    import PageTabs from './components/PageTabs.svelte';
    import SidePanel from './components/SidePanel.svelte';
    import StatusTab from './components/StatusTab.svelte';
    import ClockControls from './components/ClockControls.svelte';
    import RangeColumn from './components/RangeColumn.svelte';
    import GlobeTooltip from './components/GlobeTooltip.svelte';
    import EventPage from './pages/EventPage.svelte';
    import FindPage from './pages/FindPage.svelte';

    let cesiumContainer;
    let globeArea;
    let globeHeight = $state(0); // for the toolbar's drop down panels' height (see app.css)

    // The panel starts expanded only when the screen has room for it beside the globe (see
    // lib/layout.svelte.js). Changing layouts (e.g. rotating a phone) applies the default
    // again.
    let panelExpanded = $state(!layout.vertical);
    $effect(() => { panelExpanded = !layout.vertical; });

    onMount(() => {
        const destroyGlobe = createGlobe(cesiumContainer, { fullscreenElement: globeArea });
        eclipses.load().catch(err => console.error(err));
        return destroyGlobe;
    });

    // The event's clock's controls, along the globe's bottom: the timeline's height (a little
    // taller in the vertical layout, to be easier to touch), and the block beside it's width
    // (and height, for the range column up the globe's left edge to end above it: see
    // ClockControls). Cesium's credits go at the right: above the timeline, or, without it,
    // beside the fullscreen button, which is as tall as the timeline (see app.css).
    const clockBarHeight = $derived(layout.vertical ? 44 : 40);
    // The range column's width (see RangeColumn): room for its fields' HH:MM
    const RANGE_COLUMN_WIDTH = 64;
    let clockBlockWidth = $state(0);
    let clockBlockHeight = $state(0);

    // In the vertical layout, the range column collapses (sliding off to the left) by a button
    // of its own, like the side panel's beside the globe: hanging off its top right corner,
    // in the globe's top left corner. It's collapsed while the panel covers the globe, and,
    // when it's uncovered, comes back as it was last left by its button (`columnIntent`:
    // 'collapse' or 'expand', or null, never pressed: expanded). Beside the globe, it's
    // always there.
    const COLLAPSE_BUTTON = 40;
    let columnIntent = $state(null);
    const columnOpen = $derived(!layout.vertical || (!panelExpanded && columnIntent !== 'collapse'));
    // Where what hangs from the globe's top left corner (the status tab, and, without a mouse,
    // a tooltip: see GlobeTooltip) starts: right of the side panel's collapse button (beside
    // the globe) or of the column's (in the vertical layout)
    const cornerLeft = $derived(layout.vertical ? (columnOpen ? RANGE_COLUMN_WIDTH : 0) + COLLAPSE_BUTTON : COLLAPSE_BUTTON);

    // The vertical layout's expanded panel covers the globe: its clock waits meanwhile
    $effect(() => setGlobeCovered(layout.vertical && panelExpanded));

    // Whether the globe is still loading or drawing Find Eclipse Tracks' tracks, or an event's
    // layers (each mode reports its own)
    let renderingTracks = $state(false);
    let loadingEvent = $state(false);

    // The panel's header's and footer's heights: in the vertical layout, the globe lies
    // between them
    let headerHeight = $state(0);
    let footerHeight = $state(0);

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
                onOpen: openEvent,
                onSelect: iso => (selectedIso = iso),
                onSelectedMove: position => (selectedAnchor = position),
                onHover: iso => (hoveredIso = iso),
                onBusy: busy => (renderingTracks = busy),
            }));
            return;
        }
        const event = eclipses.selected;
        if (!event) { return; }
        untrack(() => {
            const reshown = showEvent(event, {
                flyTo: fromPage !== 'find' || flyToOpened,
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
            flyToOpened = false;
            window._paq?.push(['trackPageView', '[Eclipse ISO] ' + event.iso]);
        });
    });

    // What's under the mouse on the globe, for its tooltip: on Find Eclipse Tracks, a track
    // (its event's iso); on an event's page, one of the event's features (its description:
    // { text, glyph }, see GlobeTooltip)
    let hoveredIso = $state(null);
    let hoveredFeature = $state.raw(null);
    // What's selected on the globe: on Find Eclipse Tracks, a track tapped on a touch screen
    // (its event's iso); on an event's page, the feature clicked (its description). And
    // where its tooltip stays (on the page, following it as the camera, and a feature, move;
    // null while it's out of sight).
    let selectedIso = $state(null);
    let selectedFeature = $state.raw(null);
    let selectedAnchor = $state.raw(null);

    // A track clicked on the globe, or explored from its tooltip, opens its event's page: in
    // the vertical layout, behind the collapsed panel (without the pages' swipe, unseen), so
    // the event shows on the globe. From Find Eclipse Tracks, the camera stays where it is
    // (the track's in view), unless it's opened from elsewhere (`flyTo`: the list of
    // matching tracks), when it flies to the event, as from any other page.
    let flyToOpened = false;
    function openEvent(iso, { flyTo = false } = {}) {
        flyToOpened = flyTo;
        eclipses.select(iso);
        navigation.go('event', { swipe: !layout.vertical });
        if (layout.vertical) { panelExpanded = false; }
    }

    // The title's banner, at the scale for the screen's pixel density, dimmed a little for
    // the title over it. Beside the globe, the panel is 20rem (320px) wide. In the vertical
    // layout, the banner spans the screen (up to 40rem: see lib/layout.svelte.js), cropped to
    // the same height, so it takes the next scale up.
    const BANNER_DIM = 'rgb(0 0 0 / 0.35)';
    const banner = images => `linear-gradient(${BANNER_DIM}, ${BANNER_DIM}), image-set(${images})`;
    const BANNER = banner(`url("${banner1x}") 1x, url("${banner2x}") 2x, url("${banner4x}") 4x`);
    const WIDE_BANNER = banner(`url("${banner2x}") 1x, url("${banner4x}") 2x`);

    // Pages swipe sideways, the panel's width: deeper pages come in from the right, and back
    // toward the root from the left. Unless the move says not to (see navigation.go()): then
    // the new page just replaces the old.
    let panelWidth = $state(320);
    const swipe = sign => ({ x: sign * panelWidth * navigation.direction, opacity: 1,
                             duration: navigation.swipe ? 250 : 0, easing: cubicOut });

    // Keep the globe's layers in step with their toggles
    $effect(() => {
        for (const { name, planned } of LAYERS) {
            if (!planned) { setLayerVisible(name, layerVisibility[name]); }
        }
    });
</script>

<SidePanel bind:expanded={panelExpanded}>
    {#snippet header()}
        <div bind:offsetHeight={headerHeight} bind:offsetWidth={panelWidth}>
            <!-- The banner, with the title over it, lifted off it by a drop shadow: filling
                 the panel's width at its own proportions, or, spanning the screen in the
                 vertical layout, at the same height, cropped -->
            <h1 class="h4 flex items-center justify-center border-b border-surface-800 bg-cover bg-center px-4 whitespace-nowrap text-[1.75rem]! text-shadow-lg/80!
                       {layout.vertical ? 'h-[65px]' : 'aspect-[64/13]'}"
                style:background-image={layout.vertical ? WIDE_BANNER : BANNER}>EclipseTracks.org</h1>

            <!-- The tabs stay put while the page below them swipes -->
            <PageTabs bind:expanded={panelExpanded} />
        </div>
    {/snippet}

    <!-- The current page, under the tabs. Pages share one grid cell, so the old and new
         pages overlap while they swipe past each other. In the vertical layout, they're
         transparent, over the panel's translucent background (see SidePanel). -->
    <div class="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden">
        {#key navigation.page}
            <div class="col-start-1 row-start-1 overflow-y-auto {layout.vertical ? '' : 'bg-surface-950'}"
                 in:fly={swipe(1)} out:fly={swipe(-1)}>
                {#if navigation.page === 'find'}
                    <FindPage onShowGlobe={() => (panelExpanded = false)} onOpenEvent={iso => openEvent(iso, { flyTo: true })} />
                {:else}
                    <EventPage onShowGlobe={() => (panelExpanded = false)} />
                {/if}
            </div>
        {/key}
    </div>

    {#snippet footer()}
        <!-- Like the title, stays put whatever the page. Darker than the rest of the panel,
             its links included (Skeleton's anchor colours). -->
        <footer bind:offsetHeight={footerHeight}
                class="space-y-1 border-t border-surface-800 px-3 py-1.5 text-center text-[0.6875rem] text-surface-600
                       [--typo-anchor--color-dark:var(--color-primary-800)] [--typo-anchor--color-light:var(--color-primary-800)]">
            <p>© {new Date().getFullYear()} <a class="anchor" href="https://github.com/Frencil/eclipsetracks" target="_blank" rel="noopener">EclipseTracks.org</a> · Built by <a class="anchor" href="https://www.frencil.com/" target="_blank" rel="noopener">Christoph Clark</a></p>
            <p>Data from <a class="anchor" href="http://eclipse.gsfc.nasa.gov/solar.html" target="_blank" rel="noopener">Fred Espenak, NASA's GSFC</a></p>
        </footer>
    {/snippet}
</SidePanel>

<!-- The globe fills the screen, less the expanded panel beside it where there's room for
     both, or, in the vertical layout, less the panel's header and footer (its page
     overlays the globe). The globe resizes at once rather than animating with the panel, so
     Cesium resizes once per toggle. Its clock's controls go over its bottom, and the time
     range's column up its left edge, and go fullscreen with it. -->
<div bind:this={globeArea} bind:clientHeight={globeHeight} style:--globe-height="{globeHeight}px" style:top={layout.vertical ? headerHeight + 'px' : null}
     style:bottom={layout.vertical ? footerHeight + 'px' : null}
     style:--clock-bar="{clockBarHeight}px"
     style:--credits-left={clockState.shown ? clockBlockWidth + 5 + 'px' : null}
     style:--credits-right="{clockState.shown ? 5 : clockBarHeight + 5}px"
     style:--credits-bottom={clockState.shown ? clockBarHeight + 3 + 'px' : null}
     class="absolute inset-y-0 right-0 {panelExpanded && !layout.vertical ? 'left-80' : 'left-0'}">
    <div bind:this={cesiumContainer} class="absolute inset-0"></div>
    <!-- Beside the globe, the column starts below the side panel's collapse button, as
         tall as it's wide (see SidePanel) -->
    <!-- Above the clock's block, reaching 1px under it (it's drawn over the column), so the
         block's height rounding to whole pixels never leaves a gap between them -->
    <RangeColumn page={navigation.page} width={RANGE_COLUMN_WIDTH} top={layout.vertical ? 0 : 40}
               bottom={clockState.shown ? clockBlockHeight - 1 : 0} open={columnOpen} />
    {#if layout.vertical}
        <button type="button" onclick={() => (columnIntent = columnOpen ? 'collapse' : 'expand')}
                aria-expanded={columnOpen}
                aria-label={columnOpen ? 'Collapse range slider' : 'Expand range slider'}
                title={columnOpen ? 'Collapse range slider' : 'Expand range slider'}
                style:left="{columnOpen ? RANGE_COLUMN_WIDTH : 0}px"
                class="btn-icon hover-accent absolute top-0 size-10 rounded-none border-r border-b border-surface-800
                       bg-surface-950 text-surface-200 transition-[left] duration-200 ease-out hover:bg-surface-800">
            {#if columnOpen}<PanelLeftClose size={20} />{:else}<PanelLeftOpen size={20} />{/if}
        </button>
    {/if}
    <!-- While the globe draws Find Eclipse Tracks' tracks, or loads an event's layers, a
         status tab hangs from its top, right of the side panel's collapse button or, in the
         vertical layout, the column's (while the panel's collapsed: expanded, it hides the
         globe) -->
    {#if !layout.vertical || !panelExpanded}
        {#if navigation.page === 'find' && renderingTracks}
            <StatusTab status="Rendering Tracks..." left={cornerLeft} size={COLLAPSE_BUTTON} />
        {:else if navigation.page === 'event' && loadingEvent}
            <StatusTab status="Loading Eclipse..." left={cornerLeft} size={COLLAPSE_BUTTON} />
        {/if}
    {/if}
    {#if clockState.shown}
        <ClockControls barHeight={clockBarHeight} bind:blockWidth={clockBlockWidth} bind:blockHeight={clockBlockHeight} />
    {/if}
</div>

<!-- Tooltips for what's on the globe, while it's in sight (not covered by the vertical
     layout's expanded panel): one at a time. Hovering something other than what's selected
     shows its tooltip in place of the selected one's, which comes back (where it was) once
     the mouse leaves it. -->
{#if !(layout.vertical && panelExpanded)}
    {@const hovered = navigation.page === 'find' ? hoveredIso : hoveredFeature}
    <GlobeTooltip iso={navigation.page === 'find' ? hoveredIso : null}
                  feature={navigation.page === 'find' ? null : hoveredFeature} />
    {#if !hovered}
        <GlobeTooltip iso={navigation.page === 'find' ? selectedIso : null}
                      feature={navigation.page === 'find' ? null : selectedFeature}
                      anchor={selectedAnchor} onExplore={openEvent} cornerLeft={layout.vertical ? cornerLeft : null} />
    {/if}
{/if}
