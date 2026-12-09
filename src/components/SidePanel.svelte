<script>
    // The left column holding all non-Cesium UI. It's never dismissed, only expanded or
    // collapsed (slid off-screen) with the tab hanging off its top right corner.
    // Per-icon imports: the package's index would compile all ~1,700 icons into every build
    import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
    import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';

    let { expanded = $bindable(), children } = $props();
</script>

<!-- 20rem wide (never wider than the screen). Collapsing slides it off-screen, which takes
     the tab to the screen's left edge. -->
<aside id="side-panel" aria-label="EclipseTracks"
       class="fixed inset-y-0 left-0 z-10 w-[min(20rem,100vw)] border-r border-surface-800 bg-surface-950
              transition-transform duration-200 ease-out {expanded ? '' : '-translate-x-full'}">

    <!-- Inert while collapsed, so its off-screen content can't take focus. Its content does
         its own scrolling: this doesn't clip it, so parts of it can hang outside the column
         (as StatusTab does). -->
    <div class="h-full" inert={!expanded}>
        {@render children?.()}
    </div>

    <!-- The tab hangs outside the column, over the globe. Its left border lies over the
         column's right border, continuing it past the title's banner. When the column is
         expanded on a screen too narrow to show it there (narrower than the column plus the
         tab), it hangs just inside the column instead. -->
    <button type="button" onclick={() => (expanded = !expanded)}
            aria-controls="side-panel" aria-expanded={expanded}
            aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
            title={expanded ? 'Collapse panel' : 'Expand panel'}
            class="btn-icon absolute top-3 left-full size-10 rounded-l-none border border-surface-800
                   bg-surface-950 text-surface-200 hover:bg-surface-800
                   {expanded ? 'max-[22.5rem]:left-auto max-[22.5rem]:right-2 max-[22.5rem]:rounded-base' : ''}">
        {#if expanded}
            <PanelLeftClose size={20} />
        {:else}
            <PanelLeftOpen size={20} />
        {/if}
    </button>
</aside>
