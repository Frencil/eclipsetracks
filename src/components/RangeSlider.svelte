<script>
    // A range slider: a rail with a handle for each end and a bar between them, and a field
    // for each end (typed in, committed with Enter or on leaving it; anything not a value
    // within the range is undone, and a value past the other end swaps the ends). Vertical
    // (`orientation`, the default: the range column's, see RangeColumn), lowest at the top,
    // a field above the rail and below it; or horizontal (the Date Range filter's, see
    // YearRange), lowest at the left, the fields above the rail, at either side, and `ticks`
    // (values) marked and labelled below it.
    //
    // Dragging a handle moves its end; dragged past the other, it swaps ends with it (see
    // dragEnd()). Pressing the rail elsewhere moves the nearer handle there, and drags it on.
    // Dragging the bar moves the whole range along, the same length, stopping cleanly at
    // either end. Handles and the
    // bar take the theme's colour when hovered, lighter while dragged. `marker`, if given, is
    // marked across the rail (a line with a dot, like the timeline's playhead, smaller), and
    // can be dragged too, only between the ends, for `onMarker(value)` to hear (continuously:
    // not in steps). `onMarkerHover(hovered)` and `onMarkerDrag(dragging)` hear when it's
    // hovered and dragged, and `markerActive` makes it look so (lighter and bigger): so it can
    // be one of two handles of the same control, lit together. Likewise `linkedHovered` and
    // `linkedDragging` (a part: 'handle0', 'handle1', 'bar', or null) light up a part as
    // hovered or dragged, for its companion elsewhere (another slider of the same range, or
    // the window's handles on the globe: see RangeColumn), and `onParts({ hovered, dragging
    // })` hears which of this one's parts are (to light up its companions).
    //
    // `min`, `max`, `value` ([start, end]) and `step` are numbers, `onChange(start, end)`
    // hears every change as it's made (during drags too), and `format(value)` and
    // `parse(text, near)` turn values into the fields' text and back (`near`: the end's value,
    // for parse to resolve ambiguity; returning null for text that isn't a value).
    let { min, max, value, step = 1, minSpan = 0, onChange, format = String, parse, marker = null,
          onMarker = null, onMarkerHover = () => {}, onMarkerDrag = () => {}, markerActive = false,
          linkedHovered = null, linkedDragging = null, onParts = () => {},
          labels = ['Start', 'End'], fieldClass = '', orientation = 'vertical', ticks = [] } = $props();

    const vertical = $derived(orientation === 'vertical');
    // A position along the rail (a fraction), as styles: from the top, or the left
    const along = f => `${f * 100}%`;

    let rail;
    let drag = $state(null); // { part: 'handle' | 'bar' | 'marker', index, grab, start, end }
    let hovered = $state(null); // 'handle0', 'handle1' or 'bar'

    const span = $derived(Math.max(max - min, Number.EPSILON));
    const fraction = v => Math.min(1, Math.max(0, (v - min) / span));
    // Values are whole steps (e.g. whole minutes), except the range's own ends, which needn't
    // be (dragged to either, a handle's there exactly)
    const snap = v => (v <= min ? min : v >= max ? max : clamp(Math.round(v / step) * step, min, max));
    const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

    function valueAt(event) {
        const rect = rail.getBoundingClientRect();
        const f = vertical ? (event.clientY - rect.top) / rect.height : (event.clientX - rect.left) / rect.width;
        return min + clamp(f, 0, 1) * span;
    }

    // Move one end to v, the other (by default) staying where it is, `minSpan` from it at the
    // nearest
    function setEnd(index, v, other = value[1 - index]) {
        if (index === 0) {
            onChange(clamp(snap(v), min, other - minSpan), other);
        } else {
            onChange(other, clamp(snap(v), other + minSpan, max));
        }
    }

    // A handle dragged past the other (by more than `minSpan`) becomes the other end, the
    // other staying put: so either handle reaches anywhere in the range. Short of that it
    // stops `minSpan` from the other (as it does against the other at either end of the
    // range, where it can't get past).
    function dragEnd(v) {
        const fixed = value[1 - drag.index];
        if (drag.index === 1 ? v < fixed - minSpan : v > fixed + minSpan) {
            drag.index = 1 - drag.index;
            hovered = null;
        }
        setEnd(drag.index, v, fixed);
    }

    function onPointerDown(event) {
        if (event.button !== 0) { return; }
        const part = event.target.closest('[data-part]')?.dataset.part;
        const v = valueAt(event);
        const [start, end] = value;
        if (part === 'marker') {
            drag = { part: 'marker', grab: marker - v };
            onMarkerDrag(true);
        } else if (part === 'bar') {
            drag = { part: 'bar', grab: v, start, end };
        } else {
            const index = part === 'handle0' ? 0 : part === 'handle1' ? 1
                : Math.abs(v - start) <= Math.abs(v - end) ? 0 : 1;
            drag = { part: 'handle', index };
            if (!part) { setEnd(index, v); }
        }
        rail.setPointerCapture(event.pointerId);
        event.preventDefault();
    }
    function onPointerMove(event) {
        if (!drag) { return; }
        const v = valueAt(event);
        if (drag.part === 'marker') {
            onMarker(clamp(v + drag.grab, value[0], value[1]));
        } else if (drag.part === 'bar') {
            // Moved together, by as much as the ends of the range allow
            const shift = clamp(Math.round((v - drag.grab) / step) * step, min - drag.start, max - drag.end);
            onChange(drag.start + shift, drag.end + shift);
        } else {
            dragEnd(v);
        }
    }
    function onPointerUp() {
        if (drag?.part === 'marker') { onMarkerDrag(false); }
        drag = null;
    }

    // From the keyboard, on a handle: a step at a time (ten with Shift)
    function onKeyDown(index, event) {
        const direction = (vertical ? { ArrowUp: -1, ArrowDown: 1 } : { ArrowLeft: -1, ArrowRight: 1 })[event.key];
        if (!direction) { return; }
        event.preventDefault();
        setEnd(index, value[index] + direction * step * (event.shiftKey ? 10 : 1));
    }

    // A field's text, once it's committed: an end's new value, if it's one (see above);
    // whatever was typed, the field then shows what's set
    function commit(index, input) {
        let v = parse(input.value, value[index]);
        const [start, end] = value;
        // Just past either end of the range (less than a step: e.g. the minute an event
        // starts in) counts as that end
        if (v !== null && v < min && v > min - step) { v = min; }
        if (v !== null && v > max && v < max + step) { v = max; }
        const other = index === 0 ? end : start;
        if (v !== null && Number.isFinite(v) && v >= min && v <= max && Math.abs(v - other) >= minSpan) {
            // Past the other end, the two trade places
            onChange(Math.min(v, other), Math.max(v, other));
        }
        input.value = format(value[index]);
    }

    $effect(() => {
        document.documentElement.classList.toggle('range-dragging', drag !== null);
        return () => document.documentElement.classList.remove('range-dragging');
    });

    const draggedPart = $derived(drag?.part === 'bar' ? 'bar' : drag?.part === 'handle' ? 'handle' + drag.index : null);
    const active = part => draggedPart === part;
    // Lit as dragged (here or by its companion), or as hovered
    const litDragged = part => active(part) || linkedDragging === part;
    const litHovered = part => (hovered === part && !drag) || linkedHovered === part;
    $effect(() => {
        onParts({ hovered: drag ? null : hovered, dragging: draggedPart });
    });
    $effect(() => () => onParts({ hovered: null, dragging: null }));
</script>

{#snippet field(index)}
    <input type="text" aria-label={labels[index]} value={format(value[index])}
           onchange={e => commit(index, e.currentTarget)}
           onkeydown={e => e.key === 'Enter' && e.currentTarget.blur()}
           class="input shrink-0 px-1 py-1 text-center text-xs tabular-nums {vertical ? 'w-full' : 'w-20 text-sm'} {fieldClass}" />
{/snippet}

{#snippet slider()}
    <!-- The rail, inset so the handles at its ends fit -->
    <div class="relative {vertical ? 'min-h-0 flex-1 py-2' : 'h-10 px-2'}">
        <div bind:this={rail} role="presentation"
             onpointerdown={onPointerDown} onpointermove={onPointerMove} onpointerup={onPointerUp} onpointercancel={onPointerUp}
             class="relative cursor-pointer touch-none {vertical ? 'h-full' : 'h-full w-full'}">
            <div class="pointer-events-none absolute rounded-full bg-surface-800
                        {vertical ? 'inset-y-0 left-1/2 w-1 -translate-x-1/2' : 'inset-x-0 top-1/2 h-1 -translate-y-1/2'}"></div>
            <!-- The bar between the handles -->
            <div data-part="bar" role="presentation"
                 onpointerenter={() => (hovered = 'bar')} onpointerleave={() => hovered === 'bar' && (hovered = null)}
                 style:top={vertical ? along(fraction(value[0])) : null}
                 style:bottom={vertical ? along(1 - fraction(value[1])) : null}
                 style:left={vertical ? null : along(fraction(value[0]))}
                 style:right={vertical ? null : along(1 - fraction(value[1]))}
                 class="absolute rounded-full {vertical ? 'left-1/2 w-2 -translate-x-1/2' : 'top-1/2 h-2 -translate-y-1/2'}
                        {active('bar') ? 'cursor-grabbing' : 'cursor-grab'}
                        {litDragged('bar') ? 'bg-warning-300' : litHovered('bar') ? 'bg-warning-500' : 'bg-surface-300'}"></div>
            {#if vertical && marker !== null && marker >= min && marker <= max}
                <!-- The marker: a line across the rail with a dot at its middle. Its handle, to
                     grab it by, is taller than it, to be easy to get hold of. -->
                {@const lit = markerActive}
                <div data-part={onMarker ? 'marker' : null} role="presentation"
                     onpointerenter={() => onMarkerHover(true)} onpointerleave={() => onMarkerHover(false)}
                     class="absolute inset-x-0 h-4 -translate-y-1/2
                            {onMarker ? (drag?.part === 'marker' ? 'cursor-grabbing' : 'cursor-grab') : 'pointer-events-none'}"
                     style:top={along(fraction(marker))}>
                    <div class="absolute inset-x-1 top-1/2 -translate-y-1/2 transition-all duration-100
                                {lit ? 'h-1 bg-warning-300' : 'h-0.5 bg-warning-400'}"></div>
                    <div class="absolute top-1/2 left-1/2 size-2 -translate-1/2 rounded-full border border-surface-950 transition-all duration-100
                                {lit ? 'scale-150 bg-warning-300 ring-4 ring-warning-400/30' : 'bg-warning-400'}"></div>
                </div>
            {/if}
            {#each value as v, index (index)}
                {@const part = 'handle' + index}
                <div data-part={part} role="slider" tabindex="0" aria-label={labels[index]} aria-orientation={orientation}
                     aria-valuemin={min} aria-valuemax={max} aria-valuenow={v} aria-valuetext={format(v)}
                     onpointerenter={() => (hovered = part)} onpointerleave={() => hovered === part && (hovered = null)}
                     onkeydown={e => onKeyDown(index, e)}
                     style:top={vertical ? along(fraction(v)) : '50%'}
                     style:left={vertical ? '50%' : along(fraction(v))}
                     class="absolute -translate-1/2 rounded-full bg-surface-950 outline-none
                            focus-visible:ring-offset-2 focus-visible:ring-offset-surface-950
                            {vertical ? 'h-3 w-7' : 'h-7 w-3'}
                            {active(part) ? 'cursor-grabbing' : 'cursor-grab'}
                            {litDragged(part) ? 'shadow-[inset_0_0_0_2px_var(--color-warning-300)]'
                              : litHovered(part) ? 'shadow-[inset_0_0_0_2px_var(--color-warning-500)]'
                              : 'shadow-[inset_0_0_0_2px_var(--color-surface-300)]'}"></div>
            {/each}
        </div>
    </div>
{/snippet}

{#if vertical}
    <div class="flex h-full flex-col items-stretch gap-2 px-1.5 py-2 select-none">
        {@render field(0)}
        {@render slider()}
        {@render field(1)}
    </div>
{:else}
    <div class="select-none">
        <div class="flex justify-between">
            {@render field(0)}
            {@render field(1)}
        </div>
        {@render slider()}
        {#if ticks.length}
            <!-- The ticks, under the rail (inset as it is) -->
            <div class="relative mx-2 -mt-1 h-6 text-xs text-surface-400">
                {#each ticks as tick (tick)}
                    <span class="absolute flex -translate-x-1/2 flex-col items-center gap-0.5" style:left={along(fraction(tick))}>
                        <span class="h-1.5 w-px bg-surface-500"></span>
                        <span class="tabular-nums">{format(tick)}</span>
                    </span>
                {/each}
            </div>
        {/if}
    </div>
{/if}

<style>
    /* While dragging, the pointer can wander off what it's dragging: it keeps the grabbing hand */
    :global(html.range-dragging *) {
        cursor: grabbing !important;
    }
</style>
