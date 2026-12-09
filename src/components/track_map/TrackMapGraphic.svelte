<script>
    // Draws a track map from an outline already loaded: land silhouettes over ocean, the
    // track as one exaggerated shape, framed on the track (see lib/track_map/geometry.js),
    // and the event's type in the top left corner. Use TrackMap, which loads all this by
    // event id; this is the drawing alone.
    import { frame } from '../../lib/track_map/geometry.js';

    let {
        outline,                // from loadTrackOutline() (lib/track_map/data.js)
        width,
        height,
        type = null,            // 'total', 'annular' or 'hybrid': shown in a corner if given
        zoom = 'auto',          // 1 world, 2 hemisphere, 4 quarter, or 'auto' (see frame())
        projection = 'auto',    // 'auto' (polar for tracks around a pole) or 'equirectangular'
        exaggerate = null,      // track outline width in pixels; null scales with the map's size
        label = '',             // the accessible name; '' makes the map decorative
    } = $props();

    const view = $derived(frame(outline, width, height, zoom, projection));
    const stroke = $derived(exaggerate ?? Math.max(2, Math.round(Math.min(width, height * 2) / 70)));

    // Equirectangular maps draw everything three times, a world's width apart, so views can
    // wrap around
    const offsets = [-360, 0, 360];

    // The type corner: a square box over the map's corner, whose outer edges are hidden past
    // the map's own (rounded) edges, leaving a divider along its bottom and right with the
    // map's corner radius
    const badge = $derived(Math.round(Math.min(width, height) * 0.36));

    // Polar maps mark their pole (map coordinates 0, 0, which rotating leaves in place) with
    // a small cross and N or S, the same size in pixels on every map so it stays legible. It's
    // drawn in the color the pole isn't: land's over the Arctic Ocean, ocean's over Antarctica.
    const poleMark = $derived.by(() => {
        if (view.projection !== 'polar') { return null; }
        const x = Math.round((-view.x / view.w) * width);
        const y = Math.round((-view.y / view.h) * height);
        if (x < 0 || x > width || y < 0 || y > height) { return null; }
        return view.pole > 0
            ? { x, y, letter: 'N', color: 'fill-surface-500 stroke-surface-500' }
            : { x, y, letter: 'S', color: 'fill-surface-800 stroke-surface-800' };
    });
</script>

<svg {width} {height} viewBox="0 0 {width} {height}" role={label ? 'img' : undefined}
     aria-label={label || undefined} aria-hidden={label ? undefined : 'true'}
     class="block shrink-0 rounded-base">
    <svg {width} {height} viewBox="{view.x} {view.y} {view.w} {view.h}">
        <rect x={view.x} y={view.y} width={view.w} height={view.h} class="fill-surface-800" />
        {#if view.projection === 'polar'}
            <g transform="rotate({view.rotate})">
                <use href="#world-land-{view.pole > 0 ? 'north' : 'south'}" class="fill-surface-500" />
                <path d={outline.polarPath} vector-effect="non-scaling-stroke" stroke-width={stroke}
                      stroke-linejoin="round" class="fill-warning-500 stroke-warning-500" />
            </g>
        {:else}
            {#each offsets as dx (dx)}
                <use href="#world-land-equirectangular" x={dx} class="fill-surface-500" />
            {/each}
            {#each offsets as dx (dx)}
                <path d={outline.path} transform="translate({dx} 0)" vector-effect="non-scaling-stroke"
                      stroke-width={stroke} stroke-linejoin="round" class="fill-warning-500 stroke-warning-500" />
            {/each}
        {/if}
    </svg>
    {#if poleMark}
        {@const { x, y, letter, color } = poleMark}
        <g class={color}>
            <path d="M{x - 6} {y}h12M{x} {y - 6}v12" stroke-width="2" />
            <text x={x + 4} y={y + 4} dominant-baseline="hanging" font-size="11" font-weight="600"
                  stroke="none">{letter}</text>
        </g>
    {/if}
    {#if type}
        <rect x={-badge} y={-badge} width={2 * badge + 0.5} height={2 * badge + 0.5} style:rx="var(--radius-base)"
              stroke-width="1" class="fill-surface-900 stroke-surface-500" />
        <use href="#eclipse-{type}" x={badge * 0.12} y={badge * 0.12} width={badge * 0.76} height={badge * 0.76}
             class="fill-warning-500 stroke-warning-500" />
    {/if}
</svg>
