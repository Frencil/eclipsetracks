<script>
    // The event's clock's controls, along the bottom of the globe (in place of Cesium's own):
    // at the left, a block with the time (in the viewer's time zone, or UTC: clicking the
    // zone switches, where they differ: see clock.svelte.js), a play/pause button and the
    // speed (see SPEEDS); beside it, lower, the timeline: the clock's window of the event (see
    // RangeColumn), with ticks, to scrub through. In the vertical layout (on a phone, most
    // likely), everything's a little bigger, to be easier to touch. `barHeight` is the
    // timeline's height, and `blockWidth` and `blockHeight` the block's size (bound), for
    // placing Cesium's credits above and beside them, and ending the range column
    // above the block. The timeline leaves room at its right end for Cesium's fullscreen
    // button, which is restyled to match (see app.css).
    import Minus from '@lucide/svelte/icons/minus';
    import Pause from '@lucide/svelte/icons/pause';
    import Play from '@lucide/svelte/icons/play';
    import Plus from '@lucide/svelte/icons/plus';
    import { clockState, LOCAL_IS_UTC, nowHandleActive, setNowHandle, shownZone, SPEEDS, timeZone, zoneOffset } from '../lib/clock.svelte.js';
    import { setClockPlaying, setClockRealTime, setClockSpeed, setClockNow, setClockTimelineWidth } from '../lib/globe.js';
    import { layout } from '../lib/layout.svelte.js';

    let { barHeight, blockWidth = $bindable(0), blockHeight = $bindable(0) } = $props();

    // The time, as shown, in the zone chosen: its date, time of day and time zone
    const zone = $derived(shownZone());
    const format = options => new Intl.DateTimeFormat(undefined, { timeZone: zone, ...options });
    const dateFormat = $derived(format({ month: 'short', day: 'numeric', year: 'numeric' }));
    const timeFormat = $derived(format({ hour: 'numeric', minute: '2-digit', second: '2-digit' }));
    const zoneFormat = $derived(format({ timeZoneName: 'short' }));
    const zoneName = time => zoneFormat.formatToParts(time).find(part => part.type === 'timeZoneName')?.value ?? '';
    // Ticks' labels: hours and minutes (24-hour), and seconds too where they're less than a
    // minute apart
    const tickFormat = $derived(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }));
    const secondsTickFormat = $derived(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }));

    // Speeds a step slower and faster than the clock's (none past either end of SPEEDS)
    const slower = $derived(SPEEDS.findLast(speed => speed < clockState.speed));
    const faster = $derived(SPEEDS.find(speed => speed > clockState.speed));

    // The timeline: the clock's window (see clock.svelte.js), where the clock is along it, and its
    // ticks. Labeled ticks are at the finest round interval leaving room for their labels
    // between them; unlabeled ones between them, at the finest round interval dividing it
    // that's still a few pixels apart. Round, that is, in the zone shown (e.g. on the hour).
    const SECOND = 1000;
    const MINUTE = 60 * SECOND;
    const HOUR = 60 * MINUTE;
    const INTERVALS = [1, 2, 5, 10, 15, 30].map(s => s * SECOND)
        .concat([1, 2, 5, 10, 15, 30].map(m => m * MINUTE), [1, 2, 3, 6, 12, 24].map(h => h * HOUR));
    let timelineWidth = $state(0);
    const span = $derived(Math.max(1, clockState.windowEnd - clockState.windowStart));
    const fraction = $derived(Math.min(1, Math.max(0, (clockState.now - clockState.windowStart) / span)));
    const ticks = $derived.by(() => {
        if (!timelineWidth) { return { minor: 0, list: [] }; }
        const perMs = timelineWidth / span;
        // Labels with seconds are wider, so need more room
        const major = INTERVALS.find(interval => interval * perMs >= (interval < MINUTE ? LABEL_SPACING_SECONDS : LABEL_SPACING))
            ?? INTERVALS.at(-1);
        const minor = INTERVALS.find(interval => major % interval === 0 && interval * perMs >= TICK_SPACING) ?? major;
        const offset = zoneOffset(clockState.windowStart);
        const labels = major < MINUTE ? secondsTickFormat : tickFormat;
        const list = [];
        const first = Math.ceil((clockState.windowStart + offset) / minor) * minor - offset;
        for (let time = first; time <= clockState.windowEnd; time += minor) {
            const x = (time - clockState.windowStart) * perMs;
            const isMajor = (time + offset) % major === 0;
            const labeled = isMajor && x > 24 && x < timelineWidth - 24;
            list.push({ time, x, major: isMajor, label: labeled ? labels.format(time) : null });
        }
        return { minor, major, list };
    });
    const LABEL_SPACING = 56; // pixels
    const LABEL_SPACING_SECONDS = 72;
    const TICK_SPACING = 8;
    // The playhead's pace depends on the timeline's width (see crossingSeconds())
    $effect(() => setClockTimelineWidth(timelineWidth));

    // Scrubbing: pressing on the timeline moves the clock there, and dragging moves it along.
    // Grabbing the playhead (anywhere on its handle, wider than it looks) drags it from
    // where it is, without moving it first.
    let timeline;
    let handle;
    let scrubbing = $state(false);
    // The playhead's a now handle: dragging any lights them all (see nowHandle)
    $effect(() => {
        setNowHandle('timeline', 'dragging', scrubbing);
    });
    let grabOffset = 0; // from where the playhead was grabbed to the playhead, in pixels
    function scrubTo(clientX) {
        const rect = timeline.getBoundingClientRect();
        setClockNow(clockState.windowStart + ((clientX + grabOffset - rect.left) / rect.width) * span);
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
            setClockNow(clockState.now + step);
        } else if (event.key === 'Home' || event.key === 'End') {
            setClockNow(event.key === 'Home' ? clockState.windowStart : clockState.windowEnd);
        } else {
            return;
        }
        event.preventDefault();
    }

    const button = $derived(layout.vertical ? 'size-10' : 'size-9');
    const icon = $derived(layout.vertical ? 20 : 18);
    const speedButton = $derived(layout.vertical ? 'size-7' : 'size-6');
    const speedIcon = $derived(layout.vertical ? 14 : 12);
    // The speed's pill and the real-time one, the same size: as tall as the speed's buttons,
    // and wide enough for them and any speed (0.25×) between them
    const speedHeight = $derived(layout.vertical ? 'h-[30px]' : 'h-[26px]');
    const speedWidth = $derived(layout.vertical ? 'w-[94px]' : 'w-[86px]');

    // The block's top right corner is cut off at 45° (`cut` pixels each way): there, the
    // globe shows through, and takes the pointer (clip-path clips hit testing too). Its top
    // and right borders are drawn along the cut (an SVG over the block: its own borders,
    // transparent, keep its size). The cut runs from the timeline's top left corner up to
    // the block's top, unless that comes within ZONE_CLEARANCE pixels (across) of the time
    // zone's pill, right of the time (wider or narrower with the time and the zone): then
    // it starts higher up the block's right edge, as far as it takes to keep clear.
    const ZONE_CLEARANCE = 12;
    const timeText = $derived(timeFormat.format(clockState.now));
    const zoneText = $derived(zoneName(clockState.now));
    let zoneLabel = $state();
    let zoneCorner = $state(null); // the pill's top right corner, in the block's border box
    $effect(() => {
        // Read again as the time, the zone or the block change
        void timeText; void zoneText; void blockWidth; void blockHeight;
        if (!zoneLabel) { zoneCorner = null; return; }
        // Its offsets are from the block's padding box: below its 1px top border
        const x = zoneLabel.offsetLeft + zoneLabel.offsetWidth;
        const y = zoneLabel.offsetTop + 1;
        if (zoneCorner?.x !== x || zoneCorner?.y !== y) { zoneCorner = { x, y }; }
    });
    // Along the cut, at a height y from the block's top, the block reaches blockWidth - cut + y
    const cut = $derived(Math.max(0, Math.min(blockHeight - barHeight,
        zoneCorner ? blockWidth + zoneCorner.y - zoneCorner.x - ZONE_CLEARANCE : Infinity)));
    const clip = $derived(`polygon(0 0, calc(100% - ${cut}px) 0, 100% ${cut}px, 100% 100%, 0 100%)`);
    const outline = $derived(`M0 0.5 H${blockWidth - cut - 0.5} L${blockWidth - 0.5} ${cut + 0.5} V${blockHeight}`);
</script>

<div class="pointer-events-none absolute inset-x-0 bottom-0 flex items-end select-none">
    <!-- The block: the time, then play/pause and the speed -->
    <div bind:offsetWidth={blockWidth} bind:offsetHeight={blockHeight} data-globe-bottom
         style:clip-path={clip}
         class="pointer-events-auto relative flex flex-col gap-2 border-t border-r border-transparent bg-surface-950
                {layout.vertical ? 'py-2.5 pr-3.5 pl-[11px]' : 'py-2 pr-3 pl-[9px]'}">
        <svg class="pointer-events-none absolute -top-px -left-px overflow-visible" width={blockWidth} height={blockHeight}
             aria-hidden="true">
            <path d={outline} fill="none" class="stroke-surface-800" stroke-width="1" />
        </svg>
        <div class="text-left leading-tight" aria-live="off">
            <p class="text-xs text-surface-400">{dateFormat.format(clockState.now)}</p>
            <!-- A whole number of pixels tall, so the block's top (and its border) lands on a
                 pixel -->
            <p class="flex h-5 items-baseline gap-1 text-surface-100">
                <span class="text-[15px] font-semibold tabular-nums">{timeText}</span>
                {#if LOCAL_IS_UTC}
                    <span bind:this={zoneLabel} class="text-xs text-surface-400">{zoneText}</span>
                {:else}
                    <button bind:this={zoneLabel} type="button" onclick={() => (timeZone.utc = !timeZone.utc)}
                            title={timeZone.utc ? 'Show local time' : 'Show UTC'}
                            class="hover-accent rounded-full border border-surface-800 bg-surface-900 px-1.5 text-[10px] leading-4
                                   text-surface-300 hover:bg-surface-800 active:bg-surface-700">{zoneText}</button>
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
            <!-- The speed, between buttons to step it; clicking it switches to real-time, which
                 shows as a pill, clicked to switch back -->
            {#if clockState.realTime}
                <button type="button" onclick={() => setClockRealTime(false)}
                        title="Real-time playback - click to switch to relative playback speed control"
                        class="hover-accent flex {speedHeight} {speedWidth} items-center justify-center rounded-full border border-surface-800
                               bg-surface-900 text-[10px] font-semibold text-surface-200 hover:bg-surface-800 active:bg-surface-700">
                    REAL-TIME
                </button>
            {:else}
                <div class="flex {speedWidth} items-center justify-between rounded-full border border-surface-800 bg-surface-900 text-surface-200">
                    <button type="button" disabled={!slower} onclick={() => setClockSpeed(slower)}
                            aria-label="Slower" title="Relative playback speed - decrease" class="btn-icon hover-accent {speedButton} rounded-full enabled:hover:bg-surface-800 disabled:opacity-40">
                        <Minus size={speedIcon} aria-hidden="true" />
                    </button>
                    <button type="button" onclick={() => setClockRealTime(true)}
                            title="Relative playback speed - click to switch to real-time"
                            aria-label="Playback speed: {clockState.speed} times. Switch to real time"
                            class="hover-accent min-w-0 flex-1 self-stretch rounded-full text-center text-xs whitespace-nowrap tabular-nums
                                   hover:bg-surface-800 active:bg-surface-700">
                        {clockState.speed}×
                    </button>
                    <button type="button" disabled={!faster} onclick={() => setClockSpeed(faster)}
                            aria-label="Faster" title="Relative playback speed - increase" class="btn-icon hover-accent {speedButton} rounded-full enabled:hover:bg-surface-800 disabled:opacity-40">
                        <Plus size={speedIcon} aria-hidden="true" />
                    </button>
                </div>
            {/if}
        </div>
    </div>

    <!-- The timeline, up to Cesium's fullscreen button -->
    <div bind:this={timeline} bind:clientWidth={timelineWidth} data-globe-bottom
         role="slider" tabindex="0" aria-label="Time" aria-valuemin={clockState.windowStart} aria-valuemax={clockState.windowEnd}
         aria-valuenow={clockState.now}
         aria-valuetext="{dateFormat.format(clockState.now)}, {timeFormat.format(clockState.now)} {zoneName(clockState.now)}"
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
             it's hovered or dragged (or another now handle is: see nowHandle), it's
             lighter and bigger, the knob with a halo. -->
        <div bind:this={handle} data-active={nowHandleActive() || undefined}
             onpointerenter={() => setNowHandle('timeline', 'hovered', true)} onpointerleave={() => setNowHandle('timeline', 'hovered', false)}
             class="group absolute -top-2.5 bottom-0 -translate-x-1/2 {layout.vertical ? 'w-8' : 'w-6'}
                    {scrubbing ? 'cursor-grabbing' : 'cursor-grab'}"
             style:left="{fraction * 100}%">
            <div class="absolute top-2.5 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-warning-400 transition-all duration-100
                        group-data-active:w-1 group-data-active:bg-warning-300"></div>
            <div class="absolute top-1 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-surface-950 bg-warning-400
                        transition-all duration-100
                        group-data-active:scale-125 group-data-active:bg-warning-300 group-data-active:ring-4 group-data-active:ring-warning-400/30"></div>
        </div>
    </div>
</div>
