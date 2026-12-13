// URL State
// =========
// The selected event lives in the query string (`?show=<iso>`) and the viewer's camera and
// clock state in the hash, compressed with lz-string: its time, whether it runs, and its
// window (see setClockWindow() in globe.js: the clock's start and stop). Hashing happens
// whenever a camera move ends, and once the window's done changing; when the page is first
// loaded we parse any hash present and, if valid, apply it to the viewer with no
// transitioning. (Hashes from before the window was kept have no window: the whole event.)

import LZString from 'lz-string';

const Cesium = window.Cesium;

// The iso requested by the URL, if it's one of the known isos. For many years the URL
// format was `#<iso>`; now it's `?show=<iso>#<stateHash>`. Legacy URLs are rewritten.
export function isoFromUrl(isKnownIso) {
    const legacyMatch = document.location.hash.match(/^#([\d]{4}-[\d]{2}-[\d]{2})$/);
    if (legacyMatch && isKnownIso(legacyMatch[1])) {
        window.history.pushState(
            legacyMatch[1],
            'EclipseTracks.org | ' + legacyMatch[1] + ' Solar Eclipse',
            '?show=' + legacyMatch[1]
        );
        return legacyMatch[1];
    }
    const searchMatch = document.location.search.match(/show=([\d]{4}-[\d]{2}-[\d]{2})/);
    if (searchMatch && isKnownIso(searchMatch[1])) {
        return searchMatch[1];
    }
    return null;
}

// Supported types:
// - Integer: apply as precision to numeric value
// - Function: use output of function with raw value as input
const viewerToHashValueMap = [
    6, // position.x
    6, // position.y
    6, // position.z
    7, // direction.x
    7, // direction.y
    7, // direction.z
    7, // up.x
    7, // up.y
    7, // up.z
    null, // currentTime.dayNumber
    v => Math.round(v), // currentTime.secondsOfDay
    v => (v ? 1 : 0), // shouldAnimate
    v => Math.round(v), // startTime, seconds from currentTime
    v => Math.round(v), // stopTime, seconds from currentTime
];

// `animating`: whether the clock runs, if not the viewer's (e.g. while it's only paused)
export function viewerToHash(viewer, animating = viewer.clock.shouldAnimate) {
    return LZString.compressToEncodedURIComponent(
        JSON.stringify(
            [
                viewer.camera.position.x,
                viewer.camera.position.y,
                viewer.camera.position.z,
                viewer.camera.direction.x,
                viewer.camera.direction.y,
                viewer.camera.direction.z,
                viewer.camera.up.x,
                viewer.camera.up.y,
                viewer.camera.up.z,
                viewer.clock.currentTime.dayNumber,
                viewer.clock.currentTime.secondsOfDay,
                animating ? 1 : 0,
                Cesium.JulianDate.secondsDifference(viewer.clock.startTime, viewer.clock.currentTime),
                Cesium.JulianDate.secondsDifference(viewer.clock.stopTime, viewer.clock.currentTime),
            ].map((value, idx) => {
                const mapValue = viewerToHashValueMap[idx];
                if (Number.isInteger(mapValue)) {
                    return value.toPrecision(mapValue);
                }
                if (typeof mapValue == 'function') {
                    return mapValue(value);
                }
                return value;
            })
        )
    );
}

// Apply camera/clock state from a URL hash (by default, the URL's) to the viewer. Returns
// whether it succeeded. The window, if the hash has one, is set as the clock's start and stop,
// as is (for the caller to keep within the event).
export function hashToViewer(viewer, hash = document.location.hash) {
    const decompressedString = LZString.decompressFromEncodedURIComponent(hash.slice(1));
    if (!decompressedString || !decompressedString.length) {
        return false;
    }
    let values;
    try {
        values = JSON.parse(decompressedString);
    } catch (e) {
        return false;
    }
    if (
        !Array.isArray(values) ||
        (values.length != 12 && values.length != 14) ||
        values.some(v => !Number.isFinite(parseFloat(v)))
    ) {
        return false;
    }

    const floats = values.map(v => parseFloat(v));
    viewer.camera.setView({
        destination: new Cesium.Cartesian3(floats[0], floats[1], floats[2]),
        orientation: {
            direction: new Cesium.Cartesian3(floats[3], floats[4], floats[5]),
            up: new Cesium.Cartesian3(floats[6], floats[7], floats[8]),
        },
    });
    viewer.clock.currentTime = new Cesium.JulianDate(floats[9], floats[10]);
    viewer.clock.shouldAnimate = (values[11] == 1);
    if (values.length == 14 && floats[13] > floats[12]) {
        viewer.clock.startTime = Cesium.JulianDate.addSeconds(viewer.clock.currentTime, floats[12], new Cesium.JulianDate());
        viewer.clock.stopTime = Cesium.JulianDate.addSeconds(viewer.clock.currentTime, floats[13], new Cesium.JulianDate());
    }

    return true;
}
