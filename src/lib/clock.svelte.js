// The event's clock, as the globe's controls show it (see ClockControls.svelte and
// TimeRange.svelte): kept in step with Cesium's clock by globe.js, once a frame, and
// changed through globe.js (setClockPlaying(), setClockSpeed(), setClockTime(),
// jumpClockTo(), setClockWindow()). Times are in milliseconds since the epoch (as Date's).
//
// `shown`: whether there's an event's clock to show (an event's page, its clock set up).
// `playing`: whether it runs, or will once nothing pauses it (see pauseClock() in globe.js).
// `eventStart` and `eventStop`: the event's whole span. `start` and `stop`: the window of it
// the clock plays through (and the timeline shows), over and over; all of it unless it's
// been narrowed (see TimeRange). `speed`: one of SPEEDS. `realTime`: whether the clock runs
// at real time instead (its multiplier 1, whatever the speed, which is kept for switching
// back). `multiplier`: the multiple of real time that makes for (see crossingSeconds()).
// `playing`, `speed` and `realTime` are set through globe.js.
export const clockState = $state({
    shown: false,
    playing: false,
    speed: 1,
    realTime: false,
    multiplier: 1,
    eventStart: 0,
    eventStop: 0,
    start: 0,
    stop: 0,
    current: 0,
});

// The clock's time has two handles to drag it by: the timeline's playhead (ClockControls)
// and its marker in the time range's column (TimeRange). Each says when it's hovered or
// dragged, and both show it (lighter and bigger), as two handles of the one control.
export const playhead = $state({ hovered: false, dragging: false });
export const playheadActive = () => playhead.hovered || playhead.dragging;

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

// Times are shown in the viewer's own time zone, where the browser says what it is (as good
// as always), or, chosen instead (`timeZone.utc`), in UTC. Where the viewer's zone is UTC,
// there's no choice.
export const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const LOCAL_IS_UTC = ['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT', 'Etc/Universal', 'Etc/Zulu'].includes(LOCAL_TIME_ZONE);
export const timeZone = $state({ utc: LOCAL_IS_UTC });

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
