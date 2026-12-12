// The event's clock, as the globe's controls show it (see ClockControls.svelte): kept in
// step with Cesium's clock by globe.js, once a frame, and changed through globe.js
// (setClockPlaying(), setClockMultiplier(), setClockTime()). Times are in milliseconds
// since the epoch (as Date's).
//
// `shown`: whether there's an event's clock to show (an event's page, its clock set up).
// `playing`: whether it runs, or will once nothing pauses it (see pauseClock() in globe.js).
export const clockState = $state({
    shown: false,
    playing: false,
    multiplier: 1,
    start: 0,
    stop: 0,
    current: 0,
});

// The speeds offered (multiples of real time): never backwards
export const SPEEDS = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600];

// Times are shown in the viewer's own time zone, where the browser says what it is (as good
// as always), or, chosen instead (`timeZone.utc`), in UTC. Where the viewer's zone is UTC,
// there's no choice.
export const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const LOCAL_IS_UTC = ['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT', 'Etc/Universal', 'Etc/Zulu'].includes(LOCAL_TIME_ZONE);
export const timeZone = $state({ utc: LOCAL_IS_UTC });
