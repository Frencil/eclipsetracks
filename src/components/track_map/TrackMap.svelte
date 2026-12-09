<script module>
    import { mount } from 'svelte';
    import MapDefs from './MapDefs.svelte';

    // The shapes all maps share are defined once per page, by whichever map comes first
    let defsMounted = false;
    function ensureDefs() {
        if (!defsMounted) {
            defsMounted = true;
            mount(MapDefs, { target: document.body });
        }
    }
</script>

<script>
    // A small, high-contrast map of an eclipse's track, for any event by id, at any size:
    //
    //     <TrackMap id="2027-08-02" width={280} height={140} />
    //
    // Self-contained: it loads what it needs (the event's track outline, the shared land
    // shapes) and holds a placeholder of the same size meanwhile, or if the track can't be
    // loaded. The other props are TrackMapGraphic's (zoom, projection, exaggerate, label).
    import { eclipses } from '../../lib/eclipses.svelte.js';
    import { loadTrackOutline } from '../../lib/track_map/data.js';
    import TrackMapGraphic from './TrackMapGraphic.svelte';

    let { id, width, height, label = null, ...options } = $props();

    ensureDefs();

    const event = $derived(eclipses.events[id]);
    const outline = $derived(event ? loadTrackOutline(event) : null);
</script>

{#snippet placeholder(title = '')}
    <div style:width="{width}px" style:height="{height}px" {title} class="shrink-0 rounded-base bg-surface-800"></div>
{/snippet}

{#if outline}
    {#await outline}
        {@render placeholder()}
    {:then outline}
        <TrackMapGraphic {outline} {width} {height} type={event.type}
                         label={label ?? event.date_string + ' ' + event.type + ' eclipse track'} {...options} />
    {:catch err}
        {@render placeholder('Track map unavailable: ' + err.message)}
    {/await}
{:else}
    {@render placeholder()}
{/if}
