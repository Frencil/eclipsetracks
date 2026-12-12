<script>
    // The root page: how many eclipse tracks match the filters, the filters chosen (as chips
    // to dismiss), and the filter categories to choose them from. In the vertical layout, a
    // button below them shows the tracks on the globe (`onShowGlobe` collapses the panel).
    import { filters } from '../lib/filters.svelte.js';
    import FilterChips from '../components/filters/FilterChips.svelte';
    import FilterSections from '../components/filters/FilterSections.svelte';
    import GlobeButton from '../components/GlobeButton.svelte';

    let { onShowGlobe } = $props();

    const count = $derived(filters.matching.length);
</script>

<h2 class="h5 px-4 pt-3 text-center">{count} Eclipse Track{count === 1 ? '' : 's'}</h2>
<div class="px-4 py-4">
    <FilterChips />
</div>
<FilterSections />
<GlobeButton onclick={onShowGlobe}>Explore Tracks on Globe</GlobeButton>
