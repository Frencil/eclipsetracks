<script>
    // The filter categories, as full-width sections that expand one at a time (which one:
    // filterSections.open, so the chips can open them too), and below them the list of
    // matching tracks, as one more section. A section's heading is dimmed while its filter
    // isn't applied (a checklist with nothing checked); the date range always applies. The
    // list's heading is lit while any track matches; while none does, it's disabled (and
    // closed). Nothing opens on its own.
    //
    // Each heading sticks under the page's top (the count and chips: `top`, in pixels, see
    // FindPage) while its section's scrolled through, so the open one stays in view while
    // its contents scroll under it, and the others scroll by.
    import ChevronDown from '@lucide/svelte/icons/chevron-down';
    import { slide } from 'svelte/transition';
    import { eclipses, ucwords } from '../../lib/eclipses.svelte.js';
    import { filterSections, filters, TYPES } from '../../lib/filters.svelte.js';
    import CheckboxList from './CheckboxList.svelte';
    import MatchingList from './MatchingList.svelte';
    import YearRange from './YearRange.svelte';

    let { top = 0, onOpenEvent } = $props();

    const SECTIONS = [
        { id: 'dates', title: 'Date Range', applied: () => true },
        { id: 'type', title: 'Eclipse Type', applied: () => filters.types.size > 0 },
        { id: 'geography', title: 'Geography', applied: () => filters.regions.size > 0 },
        { id: 'list', title: 'List Matching Tracks', applied: () => filters.matching.length > 0, disabled: () => filters.matching.length === 0 },
    ];

    // Nothing to list: the list closes
    $effect(() => {
        if (filterSections.open === 'list' && filters.matching.length === 0) { filterSections.open = null; }
    });
</script>

<div class="border-t border-surface-800">
    {#each SECTIONS as { id, title, applied, disabled } (id)}
        {@const expanded = filterSections.open === id}
        {@const off = disabled?.() ?? false}
        <div class="border-b border-surface-800">
            <h3 class="sticky z-[5] bg-surface-950" style:top="{top}px">
                <button type="button" id="filter-{id}-heading" aria-expanded={expanded} aria-controls="filter-{id}"
                        disabled={off} onclick={() => (filterSections.open = expanded ? null : id)}
                        class="hover-accent flex w-full items-center justify-between px-4 py-3 text-sm font-semibold
                               transition-colors enabled:hover:bg-surface-900 disabled:opacity-40
                               {applied() ? 'text-surface-200' : 'text-surface-500'}
                               {expanded ? 'border-b border-surface-800' : ''}">
                    {title}
                    <ChevronDown size={16} aria-hidden="true"
                                 class="transition-transform duration-200 {expanded ? 'rotate-180' : ''}" />
                </button>
            </h3>
            {#if expanded}
                <div id="filter-{id}" role="region" aria-labelledby="filter-{id}-heading"
                     transition:slide={{ duration: 200 }}>
                    {#if id === 'list'}
                        <MatchingList onOpen={onOpenEvent} />
                    {:else}
                        <div class="px-4 py-4">
                            {#if id === 'type'}
                                <CheckboxList chosen={filters.types}
                                              options={TYPES.map(type => ({ value: type, label: ucwords(type) }))} />
                            {:else if id === 'dates'}
                                <YearRange />
                            {:else}
                                <CheckboxList chosen={filters.regions}
                                              options={eclipses.regions.map(region => ({ value: region, label: ucwords(region) }))} />
                            {/if}
                        </div>
                    {/if}
                </div>
            {/if}
        </div>
    {/each}
</div>
