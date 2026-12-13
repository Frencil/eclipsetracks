<script>
    // The event's clock's controls, along the bottom of the globe (in place of Cesium's own):
    // at the left, a block with the time (in the viewer's time zone, or UTC: clicking the
    // zone switches, where they differ: see clock.svelte.js), a
    // play/pause button and the speed; beside it, lower, the timeline: the event's span, with
    // ticks, to scrub through. In the vertical layout (on a phone, most likely), everything's
    // a little bigger, to be easier to touch. `barHeight` is the timeline's height, and
    // `blockWidth` and `blockHeight` the block's size (bound), for placing Cesium's credits
    // above and beside them, and ending the time range's column above the block. The timeline leaves room at its right end for Cesium's fullscreen button, which
    // is restyled to match (see app.css).
    import Minus from '@lucide/svelte/icons/minus';
    import Pause from '@lucide/svelte/icons/pause';
    import Play from '@lucide/svelte/icons/play';
    import Plus from '@lucide/svelte/icons/plus';
    import { clockState, LOCAL_IS_UTC, LOCAL_TIME_ZONE, SPEEDS, timeZone } from '../lib/clock.svelte.js';
    import { setClockMultiplier, setClockPlaying, setClockTime } from '../lib/globe.js';
    import { layout } from '../lib/layout.svelte.js';

    let { barHeight, blockWidth = $bindable(0), blockHeight = $bindable(0) } = $props();

    // The time, as shown, in the zone chosen: its date, time of day and time zone
    const zone = $derived(timeZone.utc ? 'UTC' : LOCAL_TIME_ZONE);
    const format = options => new Intl.DateTimeFormat(undefined, { timeZone: zone, ...options });
    const dateFormat = $derived(format({ month: 'short', day: 'numeric', year: 'numeric' }));
    const timeFormat = $derived(format({ hour: 'numeric', minute: '2-digit', second: '2-digit' }));
    const tickFormat = $derived(format({ hour: 'numeric', minute: '2-digit' }));
    const zoneFormat = $derived(format({ timeZoneName: 'short' }));
    const zoneName = time => zoneFormat.formatToParts(time).find(part => part.type === 'timeZoneName')?.value ?? '';

    // The time zone's offset from UTC at a time, in milliseconds: so ticks fall on round
    // times there (e.g. on the hour), wherever the zone is
    const partsFormat = $derived(new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
    function zoneOffset(time) {
        const parts = Object.fromEntries(partsFormat.formatToParts(time).map(({ type, value }) => [type, Number(value)]));
        const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
        return wall - Math.floor(time / 1000) * 1000;
    }

    // Speeds a step slower and faster than the clock's (none past either end of SPEEDS)
    const slower = $derived(SPEEDS.findLast(speed => speed < clockState.multiplier));
    const faster = $derived(SPEEDS.find(speed => speed > clockState.multiplier));

    // The timeline: where the clock is along it, and its ticks. Labeled ticks are at the
    // finest round interval leaving room for their labels between them; unlabeled ones
    // between them, at the finest round interval dividing it that's still a few pixels apart.
    const MINUTE = 60 * 1000;
    const HOUR = 60 * MINUTE;
    const INTERVALS = [1, 2, 5, 10, 15, 30].map(m => m * MINUTE).concat([1, 2, 3, 6, 12, 24].map(h => h * HOUR));
    const LABEL_SPACING = 72; // pixels
    const TICK_SPACING = 8;
    let timelineWidth = $state(0);
    const span = $derived(Math.max(1, clockState.stop - clockState.start));
    const fraction = $derived(Math.min(1, Math.max(0, (clockState.current - clockState.start) / span)));
    const ticks = $derived.by(() => {
        if (!timelineWidth) { return { minor: 0, list: [] }; }
        const perMs = timelineWidth / span;
        const major = INTERVALS.find(interval => interval * perMs >= LABEL_SPACING) ?? INTERVALS.at(-1);
        const minor = INTERVALS.find(interval => major % interval === 0 && interval * perMs >= TICK_SPACING) ?? major;
        const offset = zoneOffset(clockState.start);
        const list = [];
        const first = Math.ceil((clockState.start + offset) / minor) * minor - offset;
        for (let time = first; time <= clockState.stop; time += minor) {
            const x = (time - clockState.start) * perMs;
            const labeled = (time + offset) % major === 0 && x > 24 && x < timelineWidth - 24;
            list.push({ time, x, major: (time + offset) % major === 0, label: labeled ? tickFormat.format(time) : null });
        }
        return { minor, major, list };
    });

    // Scrubbing: pressing on the timeline moves the clock there, and dragging moves it along.
    // Grabbing the playhead (anywhere on its handle, wider than it looks) drags it from
    // where it is, without moving it first.
    let timeline;
    let handle;
    let scrubbing = $state(false);
    let grabOffset = 0; // from where the playhead was grabbed to the playhead, in pixels
    function scrubTo(clientX) {
        const rect = timeline.getBoundingClientRect();
        setClockTime(clockState.start + ((clientX + grabOffset - rect.left) / rect.width) * span);
    }
    function onPointerDown(event) {
        if (event.button !== 0) { return; }
        timeline.setPointerCapture(event.pointerId);
        scrubbing = true;
        if (handle.contains(event.target)) {
            const rect = timeline.getBoundingClientRect();
            grabOffset = rect.left + fraction * rect.width - event.clientX;
        } else {
            grabOffset = 0;
            scrubTo(event.clientX);
        }
    }
    function onPointerMove(event) {
        if (scrubbing) { scrubTo(event.clientX); }
    }
    function onPointerUp() {
        scrubbing = false;
    }
    // From the keyboard: a small tick's interval at a time with the arrow keys, a labeled
    // tick's with Page Up/Down, or to either end
    function onKeyDown(event) {
        const step = { ArrowLeft: -ticks.minor, ArrowRight: ticks.minor, PageDown: -ticks.major, PageUp: ticks.major }[event.key];
        if (step) {
            setClockTime(clockState.current + step);
        } else if (event.key === 'Home' || event.key === 'End') {
            setClockTime(event.key === 'Home' ? clockState.start : clockState.stop);
        } else {
            return;
        }
        event.preventDefault();
    }

    const button = $derived(layout.vertical ? 'size-10' : 'size-9');
    const icon = $derived(layout.vertical ? 20 : 18);
    const speedButton = $derived(layout.vertical ? 'size-8' : 'size-7');
    const speedIcon = $derived(layout.vertical ? 16 : 14);
</script>

<div class="pointer-events-none absolute inset-x-0 bottom-0 flex items-end select-none">
    <!-- The block: the time, then play/pause and the speed -->
    <div bind:offsetWidth={blockWidth} bind:offsetHeight={blockHeight} data-globe-bottom
         class="pointer-events-auto flex flex-col gap-2 border-t border-r border-surface-800 bg-surface-950
                {layout.vertical ? 'p-2.5' : 'p-2'}">
        <div class="text-center leading-tight" aria-live="off">
            <p class="text-xs text-surface-400">{dateFormat.format(clockState.current)}</p>
            <p class="text-surface-100">
                <span class="font-semibold tabular-nums">{timeFormat.format(clockState.current)}</span>
                {#if LOCAL_IS_UTC}
                    <span class="text-xs text-surface-400">{zoneName(clockState.current)}</span>
                {:else}
                    <button type="button" onclick={() => (timeZone.utc = !timeZone.utc)}
                            title={timeZone.utc ? 'Show local time' : 'Show UTC'}
                            class="hover-accent text-xs text-surface-400">{zoneName(clockState.current)}</button>
                {/if}
            </p>
        </div>
        <div class="flex items-center gap-2">
            <button type="button" onclick={() => setClockPlaying(!clockState.playing)}
                    aria-label={clockState.playing ? 'Pause' : 'Play'} title={clockState.playing ? 'Pause' : 'Play'}
                    class="btn-icon no-dim {button} rounded-full border border-success-700 bg-surface-900 text-success-500
                           hover:bg-surface-800">
                {#if clockState.playing}
                    <Pause size={icon} aria-hidden="true" />
                {:else}
                    <Play size={icon} aria-hidden="true" class="translate-x-px" />
                {/if}
            </button>
            <!-- The speed, between buttons to step it -->
            <div class="flex items-center rounded-full border border-surface-800 bg-surface-900 text-surface-200"
                 title="Playback speed">
                <button type="button" disabled={!slower} onclick={() => setClockMultiplier(slower)}
                        aria-label="Slower" class="btn-icon hover-accent {speedButton} rounded-full enabled:hover:bg-surface-800 disabled:opacity-40">
                    <Minus size={speedIcon} aria-hidden="true" />
                </button>
                <span class="min-w-10 text-center text-xs tabular-nums" aria-label="Playback speed: {clockState.multiplier} times">
                    {clockState.multiplier}×
                </span>
                <button type="button" disabled={!faster} onclick={() => setClockMultiplier(faster)}
                        aria-label="Faster" class="btn-icon hover-accent {speedButton} rounded-full enabled:hover:bg-surface-800 disabled:opacity-40">
                    <Plus size={speedIcon} aria-hidden="true" />
                </button>
            </div>
        </div>
    </div>

    <!-- The timeline, up to Cesium's fullscreen button -->
    <div bind:this={timeline} bind:clientWidth={timelineWidth} data-globe-bottom
         role="slider" tabindex="0" aria-label="Time" aria-valuemin={clockState.start} aria-valuemax={clockState.stop}
         aria-valuenow={clockState.current}
         aria-valuetext="{dateFormat.format(clockState.current)}, {timeFormat.format(clockState.current)} {zoneName(clockState.current)}"
         onpointerdown={onPointerDown} onpointermove={onPointerMove} onpointerup={onPointerUp} onpointercancel={onPointerUp}
         onkeydown={onKeyDown}
         style:height="{barHeight}px" style:margin-right="{barHeight}px"
         class="pointer-events-auto relative flex-1 {scrubbing ? 'cursor-grabbing' : 'cursor-pointer'} touch-none border-t border-surface-800 bg-surface-950
                focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-warning-500">
        <!-- What's played so far -->
        <div class="absolute inset-y-0 left-0 bg-warning-500/10" style:width="{fraction * 100}%"></div>
        {#each ticks.list as { time, x, major, label } (time)}
            <div class="absolute bottom-0 w-px {major ? 'h-3 bg-surface-500' : 'h-1.5 bg-surface-700'}" style:left="{x}px"></div>
            {#if label}
                <span class="absolute top-1 -translate-x-1/2 text-[0.625rem] whitespace-nowrap text-surface-400 tabular-nums"
                      style:left="{x}px">{label}</span>
            {/if}
        {/each}
        <!-- The playhead: a line, with a knob on the timeline's top edge. Its handle, to grab
             it by, is wider than it, and reaches above the knob, to be easy to touch. While
             it's hovered or dragged, it's lighter and bigger, the knob with a halo. -->
        <div bind:this={handle} data-active={scrubbing || undefined}
             class="group absolute -top-2.5 bottom-0 -translate-x-1/2 {layout.vertical ? 'w-8' : 'w-6'}
                    {scrubbing ? 'cursor-grabbing' : 'cursor-grab'}"
             style:left="{fraction * 100}%">
            <div class="absolute top-2.5 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-warning-400 transition-all duration-100
                        group-hover:w-1 group-hover:bg-warning-300 group-data-active:w-1 group-data-active:bg-warning-300"></div>
            <div class="absolute top-1 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-surface-950 bg-warning-400
                        transition-all duration-100
                        group-hover:scale-125 group-hover:bg-warning-300 group-hover:ring-4 group-hover:ring-warning-400/30
                        group-data-active:scale-125 group-data-active:bg-warning-300 group-data-active:ring-4 group-data-active:ring-warning-400/30"></div>
        </div>
    </div>
</div>
