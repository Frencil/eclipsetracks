// The event's clock, as the globe's controls show it (see ClockControls.svelte and
// RangeColumn.svelte): kept in step with Cesium's clock by globe.js, once a frame, and
// changed through globe.js (setClockPlaying(), setClockSpeed(), setClockNow(),
// jumpClockNowTo(), setClockWindow()). Times are in milliseconds since the epoch (as Date's).
//
// The words used for it, here and in the controls and globe.js:
//
// - The event span (`eventStart` to `eventEnd`): the whole event.
// - The window (`windowStart` to `windowEnd`, its two ends, numbered 0 and 1 where an end's
//   picked out): the part of the event span the clock plays through, over and over, and the
//   timeline shows; all of it unless it's been narrowed. (Cesium's clock calls them its
//   startTime and stopTime.)
// - Now (`now`): the clock's time, always within the window.
// - The timeline: the row of the clock's controls (ClockControls), the window, ticked.
// - The range column: the column up the globe's left edge (RangeColumn), a vertical range
//   slider (RangeSlider) of the event span, with the window's ends as handles and a bar
//   between them, to drag the window by. (On Find Eclipse Tracks, it's the years instead.)
// - The now handles: the timeline's playhead, the range column's marker and, on the globe,
//   the umbral shadow (see nowHandle).
// - The window handles: the range column's, and, on the globe, the marks of the window's
//   ends across the umbral track, drawn as handles (pills, not lines) while the mouse is
//   over the globe (see globeWindowHandles).
//
// `shown`: whether there's an event's clock to show (an event's page, its clock set up).
// `playing`: whether it runs, or will once nothing pauses it (see pauseClock() in globe.js).
// `speed`: one of SPEEDS. `realTime`: whether the clock runs at real time instead (its
// multiplier 1, whatever the speed, which is kept for switching back). `multiplier`: the
// multiple of real time that makes for (see crossingSeconds()). All are set through
// globe.js.
export const clockState = $state({
    shown: false,
    playing: false,
    speed: 1,
    realTime: false,
    multiplier: 1,
    eventStart: 0,
    eventEnd: 0,
    windowStart: 0,
    windowEnd: 0,
    now: 0,
});

// Which now handle (see above) is hovered, and which dragged: 'timeline', 'column', 'globe'
// or null. Each says so (setNowHandle()), and while any is, the timeline's and the range
// column's show it (lighter and bigger: nowHandleActive()), as handles of the one control.
export const nowHandle = $state({ hovered: null, dragging: null });
export const nowHandleActive = () => nowHandle.hovered !== null || nowHandle.dragging !== null;

// Say whether a now handle (`surface`: 'timeline', 'column' or 'globe') is hovered or dragged
// (`state`: 'hovered' or 'dragging'), without unsaying another's. Listeners (see
// onNowHandleChange()) hear of any change.
export function setNowHandle(surface, state, on) {
    const value = on ? surface : nowHandle[state] === surface ? null : nowHandle[state];
    if (value === nowHandle[state]) { return; }
    nowHandle[state] = value;
    for (const listener of nowHandleListeners) { listener(); }
}

// Hear of changes to nowHandle (for globe.js, which isn't reactive). Returns a remover.
const nowHandleListeners = new Set();
export function onNowHandleChange(listener) {
    nowHandleListeners.add(listener);
    return () => nowHandleListeners.delete(listener);
}

// Which of the window's handles on the globe (see globe.js) is hovered and which dragged (0
// for the window's start, 1 for its end, or null), so the range column's handles for the
// same ends light up with them (see RangeColumn)
export const globeWindowHandles = $state({ hovered: null, dragging: null });

// The speeds offered, and the one to start with. They're how fast the playhead moves across
// the timeline, whatever the window's length (so in pixels a second, whatever the window):
// see crossingSeconds().
export const SPEEDS = [0.25, 0.5, 1, 2, 3, 4];
export const DEFAULT_SPEED = 1;

// The shortest window, in milliseconds
export const MIN_WINDOW = 60 * 1000;

// How many seconds the playhead takes to cross the timeline (`width` pixels wide), at a
// speed: at 4, always 1 second; at 1, about 11 seconds on a narrow timeline (NARROW pixels
// or less) to about 38 on a wide one (WIDE or more), so it's neither too quick on a phone
// nor too slow across a big screen. The speeds are spaced evenly on a log scale (the time is
// a power of the speed), anchored at 4.
//
// The time at 1 is `base` to the power 1.75, where `base` (4 narrow to 8 wide, in proportion
// between) is what 1 first took: so 1 now goes at the pace halfway (on the log scale)
// between what 0.25 and 0.5 first did.
const NARROW = 320;
const WIDE = 1280;
export function crossingSeconds(speed, width) {
    const wide = Math.min(1, Math.max(0, (width - NARROW) / (WIDE - NARROW)));
    const base = 4 + 4 * wide;
    const atOne = Math.pow(base, 1.75);
    const k = Math.log(atOne) / Math.log(4);
    return atOne * Math.pow(speed, -k);
}

// Times are shown in UTC (`timeZone.utc`, the default), or, chosen instead, in the viewer's
// own time zone, where the browser says what it is (as good as always). Where the viewer's
// zone is UTC, there's no choice.
export const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const LOCAL_IS_UTC = ['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT', 'Etc/Universal', 'Etc/Zulu'].includes(LOCAL_TIME_ZONE);
export const timeZone = $state({ utc: true });

// The time zone times are shown in (reading timeZone, so whatever shows a time follows it)
export function shownZone() {
    return timeZone.utc ? 'UTC' : LOCAL_TIME_ZONE;
}

// A time as "HH:MM" (24-hour) in the zone shown
const hhmmFormats = new Map();
export function formatHHMM(time) {
    const zone = shownZone();
    if (!hhmmFormats.has(zone)) {
        hhmmFormats.set(zone, new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    }
    return hhmmFormats.get(zone).format(time);
}

// The zone shown's offset from UTC at a time, in milliseconds
const partsFormats = new Map();
export function zoneOffset(time) {
    const zone = shownZone();
    if (!partsFormats.has(zone)) {
        partsFormats.set(zone, new Intl.DateTimeFormat('en-US', {
            timeZone: zone, hourCycle: 'h23',
            year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
        }));
    }
    const parts = Object.fromEntries(partsFormats.get(zone).formatToParts(time).map(({ type, value }) => [type, Number(value)]));
    const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return wall - Math.floor(time / 1000) * 1000;
}

// The time typed as "HH:MM" (or "HHMM", or "H:MM") in the zone shown that's nearest `near`
// (a time: the day's taken from it, or the next's or the last's, whichever's nearest), or
// null if it isn't a time of day
export function parseHHMM(text, near) {
    const match = /^\s*(\d{1,2}):?(\d{2})\s*$/.exec(text);
    if (!match) { return null; }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) { return null; }
    const DAY = 24 * 60 * 60 * 1000;
    const offset = zoneOffset(near);
    const midnight = Math.floor((near + offset) / DAY) * DAY - offset;
    const candidates = [-DAY, 0, DAY].map(day => midnight + day + (hours * 60 + minutes) * 60 * 1000);
    return candidates.reduce((best, time) => (Math.abs(time - near) < Math.abs(best - near) ? time : best));
}
