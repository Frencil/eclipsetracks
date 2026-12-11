<script>
    // Main navigation between events: two square buttons, for the events just before and
    // after the selected one in the whole (date-ordered) list, each with that event's track
    // map and date. At either end of the list, that side's button is disabled: dimmed, with a
    // blank space for the map and no date.
    import { eclipses } from '../lib/eclipses.svelte.js';
    import TrackMap from './track_map/TrackMap.svelte';

    const sides = $derived([
        { event: eclipses.previous, label: 'Previous', direction: 'previous' },
        { event: eclipses.next, label: 'Next', direction: 'next' },
    ]);
</script>

<nav aria-label="Events" class="grid grid-cols-2 border-t border-surface-800">
    {#each sides as { event, label, direction } (direction)}
        <button type="button" disabled={!event} onclick={() => eclipses.select(event.iso)}
                aria-label={event ? `${label} event: ${event.date_string}, ${event.type}` : `No ${label.toLowerCase()} event`}
                class="flex h-36 flex-col items-center justify-start gap-1 pt-3 text-surface-200
                       enabled:hover:bg-surface-900 disabled:opacity-40
                       {direction === 'next' ? 'border-l border-surface-800' : ''}">
            <span class="flex items-center gap-1.5 text-sm font-semibold">
                {#if direction === 'previous'}
                    <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden="true" class="fill-current">
                        <path d="M8 0V10L0 5Z" />
                    </svg>
                {/if}
                {label}
                {#if direction === 'next'}
                    <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden="true" class="fill-current">
                        <path d="M0 0V10L8 5Z" />
                    </svg>
                {/if}
            </span>
            {#if event}
                <!-- Keyed by event, so a map never shows a moment of the last event's track -->
                {#key event.iso}
                    <TrackMap id={event.iso} width={140} height={70} label="" />
                {/key}
                <span class="text-sm text-surface-300">{event.date_string}</span>
            {/if}
        </button>
    {/each}
</nav>
