<script>
    import { onMount, untrack } from 'svelte';
    import { createGlobe, showEvent } from './lib/globe.js';
    import { eclipses, ucwords } from './lib/eclipses.svelte.js';
    import NowShowing from './components/NowShowing.svelte';
    import EventList from './components/EventList.svelte';

    let cesiumContainer;

    onMount(() => {
        const destroyGlobe = createGlobe(cesiumContainer);
        eclipses.load().catch(err => console.error(err));
        return destroyGlobe;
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

<!-- Main Nav Container -->
<div id="navContainer">

    <!-- title block -->
    <div class="nav_block" id="nav_title">
        <div class="info_block" style="text-align: center;">
            <!-- svelte-ignore a11y_invalid_attribute (reloads the current URL, as before) -->
            <h2><a href="">
                <img src="/favicon.ico" alt="" style="vertical-align: baseline; width: 30px; margin-bottom: -3px;"> EclipseTracks<small>.org</small>
            </a></h2>
            <p class="text-muted">Interactive Solar Eclipses with CesiumJS</p>
        </div>
    </div>

    <!-- now showing block -->
    <div class="nav_block" id="nav_showing">
        <h3>Now Showing</h3>
        <div class="info_block" id="now_showing">
            <NowShowing event={eclipses.selected} />
        </div>
    </div>

    <!-- nav / other eclipses block -->
    <div class="nav_block" id="nav_other">
        <h3>Past and Future Eclipses</h3>
        {#if eclipses.initialIso}
            <EventList />
        {:else}
            <div id="other_eclipses"><h4>...</h4></div>
        {/if}
    </div>

    <!-- credits block -->
    <div class="nav_block" id="nav_credits">
        <div class="info_block">
            <p class="text-muted">
                <!-- svelte-ignore a11y_invalid_attribute -->
                &copy; 2026 <a href="">EclipseTracks.org</a><br>
                Built and maintained by: <a href="https://www.frencil.com" target="_new">Christoph Clark (Frencil)</a>
                <br>
                Source code: <a href="https://github.com/Frencil/eclipsetracks" target="_new">github.com/Frencil/eclipsetracks</a>
                <br>
                Base data from: <a href="http://eclipse.gsfc.nasa.gov/solar.html" target="_new">Fred Espenak, NASA's GSFC</a>
            </p>
        </div>
    </div>

</div>

<!-- Cesium Container -->
<div id="cesiumContainer" bind:this={cesiumContainer}></div>
