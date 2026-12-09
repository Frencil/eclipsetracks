<script>
    // The date range filter: a slider with a handle for each end, in years, both inclusive,
    // and a field for each end to type a year into. Either handle can be either end. A handle
    // at the end of the slider (or a year typed past it) leaves that side unbounded. Ticks
    // mark the first and last years with events, and this year.
    import { Slider } from '@skeletonlabs/skeleton-svelte';
    import { eclipses } from '../../lib/eclipses.svelte.js';
    import { filters } from '../../lib/filters.svelte.js';

    const min = $derived(eclipses.firstYear);
    const max = $derived(eclipses.lastYear);
    const value = $derived([filters.fromYear ?? min, filters.toYear ?? max]);
    const thisYear = new Date().getUTCFullYear();
    const ticks = $derived([min, thisYear, max].filter(year => year >= min && year <= max));

    function setRange(from, to) {
        filters.fromYear = from <= min ? null : from;
        filters.toYear = to >= max ? null : to;
    }

    function onValueChange({ value: [from, to] }) {
        setRange(from, to);
    }

    // A year typed into one end's field, once it's committed (Enter or leaving the field):
    // kept within the slider. Typed past the other end, the two ends trade places (as the
    // handles do when one is dragged past the other). Anything but a year is undone.
    function onYearInput(index, input) {
        const year = Number.parseInt(input.value.trim(), 10);
        if (Number.isFinite(year)) {
            const years = [...value];
            years[index] = Math.min(Math.max(year, min), max);
            const [from, to] = years.sort((a, b) => a - b);
            setRange(from, to);
        }
        input.value = value[index]; // shows what was actually set, whatever was typed
    }
</script>

<!-- A handle dragged past the other swaps with it: the range is always increasing -->
<Slider {value} {min} {max} step={1} {onValueChange} thumbCollisionBehavior="swap" aria-label={['First year', 'Last year']}>
    <div class="flex justify-between">
        {#each ['First year', 'Last year'] as label, index (index)}
            <input type="text" inputmode="numeric" aria-label={label} value={value[index]}
                   onchange={e => onYearInput(index, e.currentTarget)}
                   onkeydown={e => e.key === 'Enter' && e.currentTarget.blur()}
                   class="input w-20 px-2 py-1 text-center text-sm tabular-nums" />
        {/each}
    </div>
    <!-- Clicking the track moves the nearest handle there -->
    <Slider.Control class="h-10 cursor-pointer">
        <Slider.Track class="bg-surface-800">
            <Slider.Range class="bg-surface-300" />
        </Slider.Track>
        {#each value as _, index (index)}
            <Slider.Thumb {index}
                          class="h-10 cursor-grab bg-surface-950 shadow-[inset_0_0_0_2px_var(--color-surface-300)]
                                 data-dragging:cursor-grabbing">
                <Slider.HiddenInput />
            </Slider.Thumb>
        {/each}
    </Slider.Control>
    <Slider.MarkerGroup class="-mt-1 h-6">
        {#each ticks as year (year)}
            <Slider.Marker value={year} class="flex flex-col items-center gap-0.5">
                <span class="h-1.5 w-px bg-surface-500"></span>
                <span class="tabular-nums">{year}</span>
            </Slider.Marker>
        {/each}
    </Slider.MarkerGroup>
</Slider>

<style>
    /* While a handle is dragged the mouse can wander off it (or off the panel): it's still
       dragging, so it keeps the grabbing hand everywhere */
    :global(html:has([data-scope='slider'][data-part='root'][data-dragging]) *) {
        cursor: grabbing !important;
    }
</style>
