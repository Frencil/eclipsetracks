<script>
    // Shapes every track map uses, defined once for the whole page and referenced with <use>
    // (one copy in the DOM, however many maps there are). TrackMap mounts this itself, on
    // first use: no need to place it.
    //   #world-land-equirectangular, #world-land-north, #world-land-south: the world's land
    //     for each of the maps' projections (see lib/track_map/geometry.js)
    //   #eclipse-total, #eclipse-annular, #eclipse-hybrid: event type symbols, 100 x 100,
    //     drawn in the fill color of the <use> (and the hybrid's divider in its stroke color)
    import { circle, corona, totalCorona } from '../../lib/eclipse_symbols.js';
    import { loadLandPaths } from '../../lib/track_map/data.js';

    // The ring of sunlight around the Moon in an annular eclipse, reaching the corona's rays
    const ring = circle(31) + circle(23);
</script>

<svg width="0" height="0" class="absolute" aria-hidden="true">
    <defs>
        {#await loadLandPaths() then paths}
            {#each Object.entries(paths) as [projection, d] (projection)}
                <path id="world-land-{projection}" {d} fill-rule="evenodd" />
            {/each}
        {/await}

        <!-- Total: the corona alone, its rays longer -->
        <symbol id="eclipse-total" viewBox="0 0 100 100">
            <path d={totalCorona} stroke="none" />
        </symbol>
        <!-- Annular: the corona around a ring -->
        <symbol id="eclipse-annular" viewBox="0 0 100 100">
            <path d={corona} stroke="none" />
            <path d={ring} fill-rule="evenodd" stroke="none" />
        </symbol>
        <!-- Hybrid: the corona around the left half of a ring, with a 1px line where the ring is cut -->
        <clipPath id="eclipse-hybrid-half">
            <rect width="50" height="100" />
        </clipPath>
        <symbol id="eclipse-hybrid" viewBox="0 0 100 100">
            <path d={corona} stroke="none" />
            <path d={ring} fill-rule="evenodd" stroke="none" clip-path="url(#eclipse-hybrid-half)" />
            <path d="M50 19V81" fill="none" stroke-width="1" vector-effect="non-scaling-stroke" />
        </symbol>
    </defs>
</svg>
