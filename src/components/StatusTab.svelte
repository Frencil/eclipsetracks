<script>
    // A tab with a spinner, for work in progress (`status` describes it, e.g. "Rendering
    // Tracks..."): not a button, just a status. It hangs from the globe's top, `left` pixels
    // in from its left edge: just right of the collapse button in the globe's top left corner
    // (the side panel's beside the globe; the range column's in the vertical layout, moving
    // with it). Square, `size` pixels (the button's), it slides out rightward from under it,
    // its outer corner rounded like the toolbar's.
    import LoaderCircle from '@lucide/svelte/icons/loader-circle';
    import { fly } from 'svelte/transition';

    let { status, left, size } = $props();
</script>

<!-- The outer element clips the tab to where it ends up, so it slides out from its left edge -->
<div class="pointer-events-none absolute top-0 z-10 overflow-hidden transition-[left] duration-200 ease-out" style:left="{left}px">
    <div role="status" title={status} aria-label={status} transition:fly|global={{ x: -size, opacity: 1, duration: 150 }}
         style:width="{size}px" style:height="{size}px"
         class="pointer-events-auto flex items-center justify-center rounded-br-base border-r border-b
                border-surface-800 bg-surface-950 text-surface-200">
        <LoaderCircle size={20} class="animate-spin" aria-hidden="true" />
    </div>
</div>
