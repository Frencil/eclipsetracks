<script>
    // The filters chosen, as chips. The date range always applies, so it's always the first
    // chip ("From 1950 through 2100"). Eclipse type and geography each show as one chip per
    // value chosen, dismissable (dismissing it unchooses the value), while one or two are
    // chosen; otherwise as a single chip for the category: "All eclipse types" (none chosen)
    // or "3 eclipse types", and "All geography" or "N geographic regions". The single chips
    // aren't dismissable: they're buttons that open their category's section (see
    // FilterSections), lit when hovered like the others.
    import X from '@lucide/svelte/icons/x';
    import { eclipses, ucwords } from '../../lib/eclipses.svelte.js';
    import { filterSections, filters, TYPES } from '../../lib/filters.svelte.js';

    // A category's chips, by its values chosen (`values`, in order) and its section's id
    const MAX_SEPARATE = 2;
    function categoryChips(values, chosen, section, all, some) {
        if (!values.length) { return [{ label: all, section }]; }
        if (values.length > MAX_SEPARATE) { return [{ label: some(values.length), section }]; }
        return values.map(value => ({ label: ucwords(value), remove: () => chosen.delete(value) }));
    }

    const chips = $derived([
        { label: `From ${filters.fromYear ?? eclipses.firstYear} through ${filters.toYear ?? eclipses.lastYear}`, section: 'dates' },
        ...categoryChips(TYPES.filter(type => filters.types.has(type)), filters.types, 'type',
            'All eclipse types', n => `${n} eclipse types`),
        ...categoryChips(eclipses.regions.filter(region => filters.regions.has(region)), filters.regions, 'geography',
            'All geography', n => `${n} geographic regions`),
    ]);

    const chip = 'hover-accent flex items-center gap-1.5 rounded-full border border-surface-800 bg-surface-900 py-1 text-sm text-surface-200 hover:bg-surface-800';
</script>

<ul aria-label="Filters" class="flex flex-wrap gap-2">
    {#each chips as { label, remove, section } (label)}
        <li>
            {#if remove}
                <button type="button" onclick={remove} aria-label="Remove filter: {label}" class="{chip} pr-2 pl-3">
                    {label}
                    <X size={14} aria-hidden="true" />
                </button>
            {:else}
                <button type="button" onclick={() => (filterSections.open = section)}
                        aria-controls="filter-{section}" class="{chip} px-3">{label}</button>
            {/if}
        </li>
    {/each}
</ul>
