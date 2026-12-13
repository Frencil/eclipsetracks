<script>
    // The side panel's two pages, as tabs: Find Eclipse Tracks, and the most recently viewed
    // event (always the selected one: finding tracks never changes it). Styled like
    // EventNav's previous/next buttons; the current page's tab keeps the hover highlight
    // and is in the theme color. Labels never wrap: one too long for its tab is truncated.
    //
    // In the vertical layout, the tabs also expand and collapse the panel (`expanded`): each
    // is labeled at its left, with the panel's icon at its right. The open tab (the current
    // page's, while expanded) collapses the panel. Either tab otherwise opens its page,
    // expanding the panel: the pages swipe as usual only if it was expanded already (from
    // collapsed, it just unrolls, with the new page in it).
    import PanelTopClose from '@lucide/svelte/icons/panel-top-close';
    import PanelTopOpen from '@lucide/svelte/icons/panel-top-open';
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import { layout } from '../lib/layout.svelte.js';
    import { navigation } from '../lib/navigation.svelte.js';

    let { expanded = $bindable() } = $props();

    const tabs = $derived([
        { page: 'find', label: 'Find Eclipse Tracks' },
        { page: 'event', label: eclipses.selected ? eventTitle(eclipses.selected) : '' },
    ]);

    function select(page) {
        const swipe = !layout.vertical || expanded;
        if (layout.vertical) {
            expanded = !(expanded && navigation.page === page);
        }
        navigation.go(page, { swipe });
    }
</script>

<nav aria-label="Pages" class="grid grid-cols-2 border-b border-surface-800">
    {#each tabs as { page, label }, i (page)}
        {@const current = navigation.page === page}
        {@const open = current && expanded}
        {#if layout.vertical}
            <button type="button" aria-current={current ? 'page' : undefined}
                    aria-controls="side-panel-content" aria-expanded={open}
                    title={open ? 'Collapse panel' : undefined}
                    onclick={() => select(page)}
                    class="flex min-w-0 items-center justify-between gap-2 py-3 pr-3 pl-4 text-sm
                           {current ? 'bg-surface-900 text-warning-300' : 'hover-accent'} hover:bg-surface-900
                           {i ? 'border-l border-surface-800' : ''}">
                <span class="truncate">{label}</span>
                {#if open}
                    <PanelTopClose size={18} aria-hidden="true" class="shrink-0" />
                {:else}
                    <PanelTopOpen size={18} aria-hidden="true" class="shrink-0" />
                {/if}
            </button>
        {:else}
            <button type="button" aria-current={current ? 'page' : undefined}
                    onclick={() => select(page)}
                    class="truncate px-2 py-3 text-center text-sm
                           {current ? 'cursor-default bg-surface-900 text-warning-300' : 'hover-accent hover:bg-surface-900'}
                           {i ? 'border-l border-surface-800' : ''}">{label}</button>
        {/if}
    {/each}
</nav>
