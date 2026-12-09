<script>
    // A tab with a spinner, for work in progress (`status` describes it, e.g. "Rendering
    // Tracks..."): not a button, just a status. Placed in a positioned element spanning the
    // side panel's width (the tabs row), it hangs off the panel's right edge, outside its
    // border, centered on that element, and slides out from under the panel.
    //
    // While the panel's own tab hangs just inside the panel instead (when expanded on a
    // screen too narrow for it outside: see SidePanel), this one does too, `gap` below that
    // element, sliding in from the panel's right edge.
    import LoaderCircle from '@lucide/svelte/icons/loader-circle';
    import { fly } from 'svelte/transition';

    let { status, inside = false, gap = 0 } = $props();
    const TAB = 40; // its width and height
</script>

<!-- The outer element clips the tab to where it ends up, so it slides out from an edge -->
{#if inside}
    <div class="pointer-events-none absolute right-0 z-10 overflow-hidden pr-2" style:top="calc(100% + {gap}px)">
        <div role="status" title={status} aria-label={status} transition:fly|global={{ x: TAB + 8, opacity: 1, duration: 150 }}
             class="pointer-events-auto flex size-10 items-center justify-center rounded-base border
                    border-surface-800 bg-surface-950 text-surface-200">
            <LoaderCircle size={20} class="animate-spin" aria-hidden="true" />
        </div>
    </div>
{:else}
    <div class="pointer-events-none absolute top-1/2 left-[calc(100%+1px)] z-10 -translate-y-1/2 overflow-hidden">
        <div role="status" title={status} aria-label={status} transition:fly|global={{ x: -TAB, opacity: 1, duration: 150 }}
             class="pointer-events-auto flex size-10 items-center justify-center rounded-r-base border border-l-0
                    border-surface-800 bg-surface-950 text-surface-200">
            <LoaderCircle size={20} class="animate-spin" aria-hidden="true" />
        </div>
    </div>
{/if}
