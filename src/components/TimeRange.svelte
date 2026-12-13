<script>
    // The time range: a column up the globe's left edge, styled like the side panel's,
    // `width` wide, from `top` (below the side panel's collapse button, beside the globe) down
    // to `bottom` (the clock's block, while it's shown), in pixels. In it, a vertical range
    // slider (see RangeColumn), earliest at the top:
    //
    // - On Find Eclipse Tracks, the date range, in years: the same as the Date Range filter's
    //   (both set filters' years, so they're always in step).
    // - On an event's page, once its clock's set up, the window of the event the clock plays
    //   through (and its timeline shows), in hours and minutes in the time zone shown, with
    //   the clock's time marked, to drag it by within the window (a second handle for it,
    //   besides the timeline's playhead, the two lit together: see playhead). Narrowing it
    //   zooms the timeline in. Moving it so the clock's time is left outside brings the clock
    //   to its middle (see setClockWindow()).
    import { clockState, formatHHMM, MIN_WINDOW, parseHHMM, playhead, playheadActive } from '../lib/clock.svelte.js';
    import { eclipses } from '../lib/eclipses.svelte.js';
    import { filters } from '../lib/filters.svelte.js';
    import { setClockTime, setClockWindow } from '../lib/globe.js';
    import RangeColumn from './RangeColumn.svelte';

    let { page, width, top = 0, bottom = 0 } = $props();

    const parseYear = text => (/^\s*-?\d+\s*$/.test(text) ? Number.parseInt(text, 10) : null);
</script>

<div data-time-range class="absolute left-0 border-r border-surface-800 bg-surface-950"
     style:width="{width}px" style:top="{top}px" style:bottom="{bottom}px">
    {#if page === 'find' && eclipses.firstYear !== null}
        <RangeColumn min={eclipses.firstYear} max={eclipses.lastYear}
                     value={[filters.fromYear ?? eclipses.firstYear, filters.toYear ?? eclipses.lastYear]}
                     onChange={(from, to) => filters.setYears(from, to)}
                     parse={parseYear} labels={['First year', 'Last year']} />
    {:else if page === 'event' && clockState.shown}
        <RangeColumn min={clockState.eventStart} max={clockState.eventStop}
                     value={[clockState.start, clockState.stop]} step={60 * 1000} minSpan={MIN_WINDOW}
                     onChange={setClockWindow} format={formatHHMM} parse={parseHHMM}
                     marker={clockState.current} onMarker={setClockTime} markerActive={playheadActive()}
                     onMarkerHover={hovered => (playhead.hovered = hovered)}
                     onMarkerDrag={dragging => (playhead.dragging = dragging)} labels={['Window start', 'Window end']} />
    {/if}
</div>
