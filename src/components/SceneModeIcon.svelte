<script>
    // Icons for the globe's scene modes (Cesium's scene mode picker: see lib/toolbar.js),
    // drawn like Lucide's (24 x 24, 2px round strokes in the current colour), each showing how
    // the map's grid of latitude and longitude looks on the screen in that mode, as Cesium's
    // own icons do: `mode` '3D' (a globe, its latitudes curved as seen from a little above),
    // '2D' (a flat grid) or 'ColumbusView' (the flat grid in perspective).
    let { mode, size = 24, class: className = '', ...rest } = $props();
</script>

<svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none"
     stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
     class={className} {...rest}>
    {#if mode === '3D'}
        <circle cx="12" cy="12" r="10" />
        <ellipse cx="12" cy="12" rx="4.5" ry="10" />
        <path d="M3.07 7.5Q12 10.05 20.93 7.5M2.05 13Q12 16.96 21.95 13" />
    {:else if mode === '2D'}
        <rect x="2" y="6" width="20" height="12" rx="1" />
        <path d="M8.67 6v12M15.33 6v12M2 12h20" />
    {:else}
        <path d="M6.5 6h11L22 18H2Z" />
        <path d="M10.17 6 8.67 18M13.83 6l1.5 12M4.62 11h14.76" />
    {/if}
</svg>
