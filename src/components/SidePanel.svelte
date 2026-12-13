<script>
    // The panel holding all non-Cesium UI: its `header` (the title and tabs), its page
    // (`children`) and its `footer` (the credits). It's never dismissed, only expanded or
    // collapsed. How depends on the layout (see lib/layout.svelte.js):
    //
    // - Beside the globe: a column at the left, 20rem wide, that slides off-screen to
    //   collapse, by its own button hanging off its top right corner (the globe's top left),
    //   which takes the button to the screen's left edge.
    // - Vertical: the header spans the top of the screen and the footer its bottom, and
    //   neither moves. The page between them unrolls down from under the header to expand,
    //   over the globe. The tabs in the header expand and collapse it (see PageTabs).
    // Per-icon imports: the package's index would compile all ~1,700 icons into every build
    import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
    import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
    import { layout } from '../lib/layout.svelte.js';

    let { expanded = $bindable(), header, children, footer } = $props();

    // The vertical layout's page background: the panel's colour, partly transparent, and
    // opaque again over its last 32px, to cover the credits along the bottom of Cesium's
    // viewer, whose links can't be clicked through the panel
    const panel = alpha => `color-mix(in oklab, var(--color-surface-950) ${alpha}%, transparent)`;
    const PAGE_BACKGROUND = `linear-gradient(${panel(100)} 25%, ${panel(70)} 60%, ${panel(70)} calc(100% - 72px), ${panel(100)} calc(100% - 32px))`;
</script>

{#if layout.vertical}
    <!-- Full screen, but only its parts take the pointer: the globe stays usable between
         them. The page is clipped away to collapse (from the bottom up), which also takes it
         out of the pointer's reach, and is inert, so it can't take focus. Expanded, the
         globe shows through it a little: 70% opaque, rising to opaque toward the top, where
         the page's content usually is, and opaque again at the very bottom. -->
    <aside id="side-panel" aria-label="EclipseTracks" class="pointer-events-none fixed inset-0 z-10 flex flex-col">
        <div class="pointer-events-auto bg-surface-950">
            {@render header?.()}
        </div>
        <div id="side-panel-content" inert={!expanded}
             style:background={PAGE_BACKGROUND}
             class="flex min-h-0 flex-1 flex-col transition-[clip-path] duration-200 ease-out
                    {expanded ? 'pointer-events-auto [clip-path:inset(0)]' : '[clip-path:inset(0_0_100%_0)]'}">
            {@render children?.()}
        </div>
        <div class="pointer-events-auto bg-surface-950">
            {@render footer?.()}
        </div>
    </aside>
{:else}
    <aside id="side-panel" aria-label="EclipseTracks"
           class="fixed inset-y-0 left-0 z-10 w-80 border-r border-surface-800 bg-surface-950
                  transition-transform duration-200 ease-out {expanded ? '' : '-translate-x-full'}">

        <!-- Inert while collapsed, so its off-screen content can't take focus. Its content
             does its own scrolling: this doesn't clip it, so parts of it can hang outside
             the column (as StatusTab does). -->
        <div id="side-panel-content" class="flex h-full flex-col" inert={!expanded}>
            {@render header?.()}
            {@render children?.()}
            {@render footer?.()}
        </div>

        <!-- The button hangs outside the column, over the globe, in its top left corner,
             atop the time range's column (as wide), with no left border: the panel's
             right border is beside it. -->
        <button type="button" onclick={() => (expanded = !expanded)}
                aria-controls="side-panel-content" aria-expanded={expanded}
                aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
                title={expanded ? 'Collapse panel' : 'Expand panel'}
                class="btn-icon hover-accent absolute top-0 left-full size-10 rounded-none border-r border-b border-surface-800
                       bg-surface-950 text-surface-200 hover:bg-surface-800">
            {#if expanded}<PanelLeftClose size={20} />{:else}<PanelLeftOpen size={20} />{/if}
        </button>
    </aside>
{/if}
