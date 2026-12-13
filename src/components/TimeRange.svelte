<script>
    // The time range: a column up the globe's left edge, styled like the side panel's, as
    // wide as Cesium's fullscreen button (`width`: the clock bar's height), from `top` (below
    // the side panel's collapse button, beside the globe) down to `bottom` (the clock's
    // block, while it's shown), in pixels. Empty for now.
    let { width, top = 0, bottom = 0 } = $props();
</script>

<div aria-hidden="true" data-time-range class="absolute left-0 border-r border-surface-800 bg-surface-950"
     style:width="{width}px" style:top="{top}px" style:bottom="{bottom}px"></div>
