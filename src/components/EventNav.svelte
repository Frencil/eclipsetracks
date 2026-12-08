<script>
    // Main navigation between events: two square buttons, for the previous and next events,
    // each with that event's track map and date. Either is left blank when there's no such
    // event.
    import { eclipses } from '../lib/eclipses.svelte.js';
    import TrackMap from './track_map/TrackMap.svelte';

    const sides = $derived([
        { event: eclipses.previous, label: 'Previous', direction: 'previous' },
        { event: eclipses.next, label: 'Next', direction: 'next' },
    ]);
</script>

<nav aria-label="Events" class="grid grid-cols-2 border-t border-surface-800">
    {#each sides as { event, label, direction } (direction)}
        <div class="h-40 {direction === 'next' ? 'border-l border-surface-800' : ''}">
            {#if event}
                <button type="button" onclick={() => eclipses.select(event.iso)}
                        aria-label="{label} event: {event.iso}, {event.type}"
                        class="flex size-full cursor-pointer flex-col items-center justify-center gap-2
                               text-surface-200 hover:bg-surface-900">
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
                    <TrackMap id={event.iso} width={140} height={80} label="" />
                    <span class="text-sm text-surface-300">{event.iso}</span>
                </button>
            {/if}
        </div>
    {/each}
</nav>
