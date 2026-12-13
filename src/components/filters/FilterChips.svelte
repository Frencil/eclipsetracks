<script>
    // One dismissable chip per filter chosen: dismissing it removes that filter
    import X from '@lucide/svelte/icons/x';
    import { eclipses, ucwords } from '../../lib/eclipses.svelte.js';
    import { filters, TYPES } from '../../lib/filters.svelte.js';

    const chips = $derived([
        ...(filters.fromYear === null ? [] : [{ label: 'From ' + filters.fromYear, remove: () => (filters.fromYear = null) }]),
        ...(filters.toYear === null ? [] : [{ label: 'Through ' + filters.toYear, remove: () => (filters.toYear = null) }]),
        ...TYPES.filter(type => filters.types.has(type))
            .map(type => ({ label: ucwords(type), remove: () => filters.types.delete(type) })),
        ...eclipses.regions.filter(region => filters.regions.has(region))
            .map(region => ({ label: ucwords(region), remove: () => filters.regions.delete(region) })),
    ]);
</script>

{#if chips.length}
    <ul aria-label="Filters" class="flex flex-wrap gap-2">
        {#each chips as { label, remove } (label)}
            <li>
                <button type="button" onclick={remove} aria-label="Remove filter: {label}"
                        class="hover-accent flex items-center gap-1.5 rounded-full border border-surface-800 bg-surface-900 py-1 pr-2 pl-3
                               text-sm text-surface-200 hover:bg-surface-800">
                    {label}
                    <X size={14} aria-hidden="true" />
                </button>
            </li>
        {/each}
    </ul>
{:else}
    <p class="text-sm text-surface-400">No filters</p>
{/if}
