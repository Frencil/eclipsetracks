<script>
    // The side panel's two pages, as tabs: Find Eclipse Tracks, and the most recently viewed
    // event (always the selected one: finding tracks never changes it). Styled like
    // EventNav's previous/next buttons; the current page's tab keeps the hover highlight
    // and is in the theme color. Labels never wrap: one too long for its tab is truncated.
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import { navigation } from '../lib/navigation.svelte.js';

    const tabs = $derived([
        { page: 'find', label: 'Find Eclipse Tracks' },
        { page: 'event', label: eclipses.selected ? eventTitle(eclipses.selected) : '' },
    ]);
</script>

<nav aria-label="Pages" class="grid grid-cols-2 border-b border-surface-800">
    {#each tabs as { page, label }, i (page)}
        {@const current = navigation.page === page}
        <button type="button" aria-current={current ? 'page' : undefined}
                onclick={() => navigation.go(page)}
                class="truncate px-2 py-3 text-center text-sm
                       {current ? 'cursor-default bg-surface-900 text-warning-300' : 'hover:bg-surface-900'}
                       {i ? 'border-l border-surface-800' : ''}">{label}</button>
    {/each}
</nav>
