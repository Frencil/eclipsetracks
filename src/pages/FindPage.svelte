<script>
    // The root page: how many eclipse tracks match the filters and the filters chosen (as
    // chips: see FilterChips), stuck to the page's top as it scrolls, then the filter
    // categories to choose them from, and the list of matching tracks (`onOpenEvent(iso)`
    // opens one's event). In the vertical layout, a button below them shows the tracks on
    // the globe (`onShowGlobe` collapses the panel).
    import { filters } from '../lib/filters.svelte.js';
    import FilterChips from '../components/filters/FilterChips.svelte';
    import FilterSections from '../components/filters/FilterSections.svelte';
    import GlobeButton from '../components/GlobeButton.svelte';

    let { onShowGlobe, onOpenEvent } = $props();

    const count = $derived(filters.matching.length);
    let topHeight = $state(0);
</script>

<div bind:offsetHeight={topHeight} class="sticky top-0 z-10 bg-surface-950">
    <h2 class="h5 px-4 pt-3 text-center">{count} Eclipse Track{count === 1 ? '' : 's'}</h2>
    <div class="px-4 py-4">
        <FilterChips />
    </div>
</div>
<FilterSections top={topHeight} {onOpenEvent} />
<GlobeButton onclick={onShowGlobe}>Explore Tracks on Globe</GlobeButton>
