<script>
    // The selected event: its track map, its layers on the globe, and previous/next
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import EventNav from '../components/EventNav.svelte';
    import LayerToggles from '../components/LayerToggles.svelte';
    import TrackMap from '../components/track_map/TrackMap.svelte';
</script>

<div class="flex min-h-full flex-col">
    {#if eclipses.selected}
        {@const event = eclipses.selected}
        <h2 class="h4 px-4 pt-3 text-center">{eventTitle(event)}</h2>
        <section class="mx-4 mt-3 w-[280px] space-y-3">
            <TrackMap id={event.iso} width={280} height={140} />
            <LayerToggles {event} />
        </section>

        <!-- Previous / next, at the bottom of the column -->
        <div class="mt-auto pt-4">
            <EventNav />
        </div>
    {/if}
</div>
