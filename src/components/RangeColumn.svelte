<script>
    // The range column: a column up the globe's left edge, styled like the side panel's,
    // `width` wide, from `top` (below the side panel's collapse button, beside the globe) down
    // to `bottom` (the clock's block, while it's shown), in pixels. In it, a vertical range
    // slider (see RangeSlider), earliest at the top:
    //
    // - On Find Eclipse Tracks, the date range, in years: the same as the Date Range filter's
    //   (both set filters' years, so they're always in step).
    // - On an event's page, once its clock's set up, the event span, with the window's ends
    //   as handles (and the bar between them), in hours and minutes in the time zone shown,
    //   and the clock's now marked, to drag it by within the window: one of the now handles,
    //   lit with the others (see nowHandle). Narrowing the window zooms the timeline in.
    //   Moving it so now's left outside brings now to its middle (see setClockWindow()). Each
    //   window handle lights up with its window handle on the globe (see globeWindowHandles).
    import { clockState, formatHHMM, globeWindowHandles, MIN_WINDOW, nowHandleActive, parseHHMM, setNowHandle } from '../lib/clock.svelte.js';
    import { eclipses } from '../lib/eclipses.svelte.js';
    import { filters, yearSliders } from '../lib/filters.svelte.js';
    import { setClockNow, setClockWindow } from '../lib/globe.js';
    import RangeSlider from './RangeSlider.svelte';

    let { page, width, top = 0, bottom = 0, open = true } = $props();

    // A window handle on the globe (its end: 0, 1 or null), as the slider's part for it
    const handlePart = end => (end === null ? null : 'handle' + end);

    const parseYear = text => (/^\s*-?\d+\s*$/.test(text) ? Number.parseInt(text, 10) : null);
</script>

<!-- Collapsed (`open` false: the vertical layout's, see App), it slides off to the left -->
<div data-range-column inert={!open}
     class="absolute left-0 border-r border-surface-800 bg-surface-950 transition-transform duration-200 ease-out
            {open ? '' : '-translate-x-full'}"
     style:width="{width}px" style:top="{top}px" style:bottom="{bottom}px">
    <!-- Below the side panel's collapse button (beside the globe), the column's top edge
         carries on the button's bottom border to the column's right edge, where the button's
         narrower than the column (a status tab, while it hangs there, covers it with its own) -->
    {#if top > 0}
        <div class="pointer-events-none absolute -top-px -right-px h-px bg-surface-800" style:left="{top}px"></div>
    {/if}
    {#if page === 'find' && eclipses.firstYear !== null}
        <RangeSlider min={eclipses.firstYear} max={eclipses.lastYear}
                     value={[filters.fromYear ?? eclipses.firstYear, filters.toYear ?? eclipses.lastYear]}
                     onChange={(from, to) => filters.setYears(from, to)}
                     parse={parseYear} labels={['First year', 'Last year']}
                     linkedHovered={yearSliders.filter.hovered} linkedDragging={yearSliders.filter.dragging}
                     onParts={parts => (yearSliders.column = parts)} />
    {:else if page === 'event' && clockState.shown}
        <RangeSlider min={clockState.eventStart} max={clockState.eventEnd}
                     value={[clockState.windowStart, clockState.windowEnd]} step={60 * 1000} minSpan={MIN_WINDOW}
                     onChange={setClockWindow} format={formatHHMM} parse={parseHHMM}
                     marker={clockState.now} onMarker={setClockNow} markerActive={nowHandleActive()}
                     onMarkerHover={hovered => setNowHandle('column', 'hovered', hovered)}
                     onMarkerDrag={dragging => setNowHandle('column', 'dragging', dragging)}
                     linkedHovered={handlePart(globeWindowHandles.hovered)} linkedDragging={handlePart(globeWindowHandles.dragging)} labels={['Window start', 'Window end']} />
    {/if}
</div>
