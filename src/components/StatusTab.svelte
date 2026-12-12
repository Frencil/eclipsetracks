<script>
    // A tab with a spinner, for work in progress (`status` describes it, e.g. "Rendering
    // Tracks..."): not a button, just a status. Placed in a positioned element spanning the
    // side panel's width (the tabs row), it hangs off the panel's right edge, outside its
    // border, centered on that element, and slides out from under the panel.
    //
    // In the vertical layout (`below`, where the tabs row spans the screen and ends the
    // panel's header), it hangs under the header instead, at its left end, the size of
    // Cesium's toolbar buttons and as far from the screen's edge as they are from the
    // other (the toolbar is 5px in from the corner, its 32px buttons with 2px/3px margins),
    // and slides down from under the header.
    import LoaderCircle from '@lucide/svelte/icons/loader-circle';
    import { fly } from 'svelte/transition';

    let { status, below = false } = $props();
</script>

<!-- The outer element clips the tab to where it ends up, so it slides out from an edge -->
{#if below}
    <div class="pointer-events-none absolute top-full left-2 z-10 overflow-hidden">
        <div role="status" title={status} aria-label={status} transition:fly|global={{ y: -(32 + 7), opacity: 1, duration: 150 }}
             class="pointer-events-auto mt-[7px] flex size-8 items-center justify-center rounded-[14%] border
                    border-surface-800 bg-surface-950 text-surface-200">
            <LoaderCircle size={18} class="animate-spin" aria-hidden="true" />
        </div>
    </div>
{:else}
    <div class="pointer-events-none absolute top-1/2 left-[calc(100%+1px)] z-10 -translate-y-1/2 overflow-hidden">
        <div role="status" title={status} aria-label={status} transition:fly|global={{ x: -40, opacity: 1, duration: 150 }}
             class="pointer-events-auto flex size-10 items-center justify-center rounded-r-base border border-l-0
                    border-surface-800 bg-surface-950 text-surface-200">
            <LoaderCircle size={20} class="animate-spin" aria-hidden="true" />
        </div>
    </div>
{/if}
