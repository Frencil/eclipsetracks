// The Find Eclipse Tracks filters, and the events that match them.
//
// Eclipse type and geography are sets of chosen values; an empty set means no filtering on
// that category (the same as choosing them all). The date range is a first and last year,
// both inclusive; null means unbounded on that side.

import { SvelteSet } from 'svelte/reactivity';
import { eclipses } from './eclipses.svelte.js';

export const TYPES = ['total', 'annular', 'hybrid'];

// The date range to start with: `span` years, from and to whole multiples of `step`, with
// the middle nearest now (so with the defaults, 2026 through 2035 give 2020-2040, and 2036
// gives 2030-2050). Change the defaults here to change what everyone starts with.
export function defaultYearRange({ now = new Date(), span = 20, step = 10 } = {}) {
    const middle = step * Math.ceil((now.getUTCFullYear() - step / 2) / step);
    return { from: middle - span / 2, to: middle + span / 2 };
}

class Filters {
    types = new SvelteSet();
    regions = new SvelteSet();
    fromYear = $state(null);
    toYear = $state(null);

    constructor() {
        ({ from: this.fromYear, to: this.toYear } = defaultYearRange());
    }

    // Set the date range (years, from <= to): from the first year with events, or through
    // the last, it's unbounded on that side. (The Date Range filter and the range column
    // both set it, so they're always in step.)
    setYears(from, to) {
        this.fromYear = from <= eclipses.firstYear ? null : from;
        this.toYear = to >= eclipses.lastYear ? null : to;
    }

    matches(event) {
        return (this.types.size === 0 || this.types.has(event.type))
            && (this.regions.size === 0 || event.regions.some(r => this.regions.has(r)))
            && (this.fromYear === null || event.year >= this.fromYear)
            && (this.toYear === null || event.year <= this.toYear);
    }

    // Matching events, in date order
    matching = $derived(eclipses.isos.map(iso => eclipses.events[iso]).filter(e => this.matches(e)));
}

export const filters = new Filters();

// Which filter category's section is expanded (see FilterSections): 'dates', 'type',
// 'geography', 'list' or null. The chips that stand for a category open it (see
// FilterChips).
export const filterSections = $state({ open: null });

// The date range's two sliders (the Date Range filter's and the range column's, on Find
// Eclipse Tracks): which part of each ('handle0', 'handle1', 'bar' or null) is hovered and
// dragged, so each lights up its companion in the other (see RangeSlider)
export const yearSliders = $state({
    filter: { hovered: null, dragging: null },
    column: { hovered: null, dragging: null },
});
