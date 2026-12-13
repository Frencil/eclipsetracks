<script>
    // The date range filter: a horizontal range slider (see RangeSlider, the range column's
    // too, so the two look and work alike), in years, both inclusive, with a field for each
    // end to type a year into. A handle at the end of the slider leaves that side unbounded
    // (see filters.setYears()). Ticks mark the first and last years with events, and this
    // year. Its parts light up with their companions in the range column's slider, and
    // theirs with its (see yearSliders).
    import { eclipses } from '../../lib/eclipses.svelte.js';
    import { filters, yearSliders } from '../../lib/filters.svelte.js';
    import RangeSlider from '../RangeSlider.svelte';

    const min = $derived(eclipses.firstYear);
    const max = $derived(eclipses.lastYear);
    const thisYear = new Date().getUTCFullYear();
    const ticks = $derived([min, thisYear, max].filter(year => year >= min && year <= max));

    const parseYear = text => (/^\s*-?\d+\s*$/.test(text) ? Number.parseInt(text, 10) : null);
</script>

<RangeSlider orientation="horizontal" {min} {max} value={[filters.fromYear ?? min, filters.toYear ?? max]}
             onChange={(from, to) => filters.setYears(from, to)} parse={parseYear} {ticks}
             labels={['First year', 'Last year']}
             linkedHovered={yearSliders.column.hovered} linkedDragging={yearSliders.column.dragging}
             onParts={parts => (yearSliders.filter = parts)} />
