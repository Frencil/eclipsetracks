// The Cesium side of the app: owns the viewer and everything loaded into it. Svelte drives
// it through the exported functions; no Cesium object should ever be put in Svelte state.

import { GlobeFade } from './globe_fade.js';
import { ManyTracks } from './many_tracks.js';
import { PenumbralTrack } from './penumbral_track.js';
import { decorateToolbar } from './toolbar.js';
import { UmbralTrack } from './umbral_track.js';
import { MovingAreas } from './moving_areas.js';
import { clockState, crossingSeconds, globeWindowHandles, MIN_WINDOW, nowHandle, onNowHandleChange, setNowHandle } from './clock.svelte.js';
import { layerLoading } from './layers.svelte.js';
import { decodeSampledPolygon, expandSampledPolygon } from './sampled_polygon.js';
import { bandHierarchy as band } from './shadow_band.js';
import { loadTrackCzml } from './track_czml.js';
import { viewerToHash, hashToViewer } from './url_state.js';

const Cesium = window.Cesium;

Cesium.Ion.defaultAccessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiIwZTg5YWQ4MC1lYjRiLTQ5MTItODZmYS01MTUzMzI0ODc5NDMiLCJpZCI6MTkzNTA3LCJpYXQiOjE3MDY4NDk3MzR9.TRMsdXhzoDwuo6OGLTF0JdJA0aOePU52H-mKy0ZgihI";

let viewer = null;

// The globe shows either one event ('event': showEvent()), with its clock and timeline and
// lit by the time of day, or many events' tracks at once ('tracks': showTracks()), timeless
// and evenly lit
let mode = 'event';
let currentEvent = null;

// Terrain: an event is shown on the world's terrain (unless setTerrainEnabled(false): its
// tracks and shadows are clamped to the ground, so they're drawn the same way on either, and
// their data doesn't depend on it); 'tracks' mode always uses the plain ellipsoid (flat
// terrain), so its many tracks can be drawn on its surface, with nothing to hide them, and
// so does an event until world terrain has loaded. World terrain loads once,
// asynchronously, the first time it's wanted (an event shown with it enabled). Swapping terrain drops the globe's tiles
// until they reload, so the swap is faded (see fadeTo()).
const flatTerrain = new Cesium.EllipsoidTerrainProvider();
let worldTerrain = null; // once loaded
let worldTerrainRequested = false;
let terrainEnabled = true;

// Show an event on the world's terrain, or not (flat terrain)
export function setTerrainEnabled(enabled) {
    terrainEnabled = enabled;
    if (viewer) { applyTerrain(); }
}

// Load world terrain, if it's not loaded or loading
function requestWorldTerrain() {
    if (!worldTerrainRequested) {
        worldTerrainRequested = true;
        Cesium.createWorldTerrainAsync().then(terrain => {
            worldTerrain = terrain;
            if (viewer) { applyTerrain(); }
        }).catch(err => {
            worldTerrainRequested = false;
            console.error('Unable to load world terrain: ' + err);
        });
    }
}

// Use the terrain wanted (for the mode, and whether it's enabled and loaded), fading the
// swap if it changes
function applyTerrain() {
    if (mode === 'event' && terrainEnabled) { requestWorldTerrain(); }
    const terrain = mode === 'event' && terrainEnabled && worldTerrain ? worldTerrain : flatTerrain;
    if (viewer.terrainProvider === terrain) { return; }
    fadeTo(() => { viewer.terrainProvider = terrain; });
}

// In 'tracks' mode: the tracks shown (see many_tracks.js), kept (hidden) while an event is
// shown, so coming back to them costs nothing. The track under the mouse is highlighted and
// reported to onHoverTrack (its event's iso, or null when the mouse leaves it), and clicking
// a track calls onOpenTrack with its event's iso. Without hovering (on a touch screen: see
// noHover), tapping a track selects it instead (see setSelectedTrack()).
let manyTracks = null;
let onOpenTrack = null;
let onHoverTrack = null;
let hoveredIso = null;

// Whether the screen has no hovering (a touch screen's)
const noHover = window.matchMedia('(hover: none)');

// Whether the globe is still loading or building what it's to show, in either mode (see
// updateBusy()), and who hears when that changes: each mode sets its own
let busy = false;
let onBusy = null;
let trackInput = null; // our mouse handler

// The event's layers: what draws each (once loaded: an UmbralTrack, PenumbralTrack or, for
// a shadow, MovingAreas), whether each is shown, and how to load it for the event, until
// it's loaded. Visibility carries over from event to event (the penumbra's layers start
// hidden: see layers.svelte.js). A layer is only loaded once it's first shown, so hidden
// layers cost nothing to download.
const layers = {
    umbralTrack: { drawn: null, visible: true, load: null },
    umbralShadow: { drawn: null, visible: true, load: null },
    penumbralTrack: { drawn: null, visible: false, load: null },
    penumbralShadow: { drawn: null, visible: false, load: null },
};

// The layers, bottom to top. Each is drawn clamped to the ground, in a primitive collection
// of its own (set up by createGlobe()), and ground primitives are drawn (and picked, the top
// one under the mouse) in the order of their collections: so each layer is wholly over the
// ones before it, and every part of each can be pointed at where it shows.
const LAYER_ORDER = ['penumbralTrack', 'penumbralShadow', 'umbralTrack', 'umbralShadow'];
const groundLayers = {}; // layer name => its primitive collection
let windowMarks = null; // the collection over them all for the umbral track's window marks

// The shadow layers an event may have (compact sampled polygons: see sampled_polygon.js)
const SHADOW_LAYERS = [
    { name: 'penumbralShadow', label: 'penumbral shadow', has: 'has_penumbral_shadow', path: 'penumbral_shadow_path' },
    { name: 'umbralShadow', label: 'umbral shadow', has: 'has_umbral_shadow', path: 'umbral_shadow_path' },
];

// Show or hide a layer (see `layers`), for this event and the ones after it
export function setLayerVisible(name, visible) {
    const layer = layers[name];
    layer.visible = visible;
    const holds = feature => features.get(feature)?.layer === name;
    if (!visible && hoveredFeature && holds(hoveredFeature)) { setHoveredFeature(null); }
    if (!visible && selected && holds(selected.entity)) { setSelectedFeature(null); }
    if (visible && layer.load) {
        const load = layer.load;
        layer.load = null;
        load();
    }
    showLayer(name);
}

// Load a layer for the event shown, now if it's shown, or else once it is
function loadLayer(name, load) {
    if (layers[name].visible) { load(); } else { layers[name].load = load; }
}

// Show or hide what draws a layer, as the layer's set to be in the mode
function showLayer(name) {
    const layer = layers[name];
    if (layer.drawn) { layer.drawn.visible = layer.visible && mode === 'event'; }
}

// Set what draws a layer, once it's loaded, and show it (or not)
function setDrawn(name, drawn) {
    layers[name].drawn = drawn;
    showLayer(name);
}

// Whether we've tried to load the view state from the hash. Only ever do this exactly
// once on page load _and_ don't also do a "fly-to" when doing it.
let hasTriedToLoadUrlHash = false;
// The hash the page was opened with, kept for the first event shown: the URL's may have
// changed by the time that event is set up (see showEvent())
const openingHash = document.location.hash;
// An event's camera and clock setup (see showEvent()), when it loaded while the tracks were
// shown, to run when the event is shown again
let pendingSetUp = null;
let urlLoadHashSucceeded = false;
let hasDeferredMoveEndFromUrlHashLoad = false;

// Create the viewer in the given element. Fullscreen (Cesium's button), it's
// `fullscreenElement` that fills the screen: the viewer's container, by default, or one
// holding it and controls of the page's own (see ClockControls.svelte). Returns a function
// that destroys it.
export function createGlobe(container, { fullscreenElement = container } = {}) {
    // Get the default list of available imagery providers and select Bing Maps with labels.
    const availableBaseLayers = Cesium.createDefaultImageryProviderViewModels();
    const defaultImageryProviderViewModel = availableBaseLayers.find(
        vm => vm.name === 'Bing Maps Aerial with Labels'
    ) || availableBaseLayers[0];

    viewer = new Cesium.Viewer(container, {
        imageryProviderViewModels: availableBaseLayers,
        selectedImageryProviderViewModel: defaultImageryProviderViewModel,
        // Cesium's own entity selection isn't used: an event's features have tooltips and a
        // selection of our own instead (see setHoveredFeature() and setSelectedFeature()),
        // and clicking a track in 'tracks' mode opens its event
        infoBox: false,
        selectionIndicator: false,
        // The event's clock has controls of the page's own instead (see clock.svelte.js), and
        // the toolbar a place search of ours (see toolbar.js)
        animation: false,
        geocoder: false,
        // The event's clock is set from its track's document by hand (see showEvent()), and
        // then narrowed to a window (see setClockWindow()): no data source resets it
        automaticallyTrackDataSourceClocks: false,
        timeline: false,
        fullscreenElement,
    });
    // Clicking selects an event's feature (see setMode() for 'tracks' mode); double-clicking
    // does nothing (Cesium's would have the camera follow the entity)
    viewer.screenSpaceEventHandler.setInputAction(onEventClick, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    viewer.screenSpaceEventHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    viewer.terrainProvider = flatTerrain;
    // Our place search and icons in Cesium's toolbar (see toolbar.js)
    const undecorateToolbar = decorateToolbar(viewer);

    // A new viewer has nothing loaded, whatever an earlier one had (development's hot
    // updates can replace the viewer)
    mode = 'event';
    currentEvent = null;
    looked = false;
    fade = null;
    clockPauses.clear();
    resumeAnimating = false;
    pendingSetUp = null;
    globeFade = new GlobeFade(viewer);
    manyTracks = new ManyTracks(viewer.scene, themeColor('--color-warning-500'));
    trackLineColors = {
        central: themeColor('--color-warning-500'),
        limit: themeColor('--color-error-500'),
        penumbral: themeColor('--color-secondary-500'),
    };
    areaHighlights = {
        track: themeColor('--color-warning-800'),
        shadow: themeColor('--color-warning-500'),
    };
    manyTracks.visible = false;

    // Turn on day/night lighting
    viewer.scene.globe.enableLighting = true;

    // Smooth edges with FXAA. The multisampling Cesium does by default doesn't smooth the
    // edges of lines clamped to the ground (track lines): their shader cuts them off sharply.
    viewer.scene.postProcessStages.fxaa.enabled = true;

    // The event's layers' collections, in order (see LAYER_ORDER)
    const eventGround = viewer.scene.groundPrimitives.add(new Cesium.PrimitiveCollection());
    for (const name of LAYER_ORDER) { groundLayers[name] = eventGround.add(new Cesium.PrimitiveCollection()); }
    // Over them all, the umbral track's marks of the clock's window (see umbral_track.js)
    windowMarks = eventGround.add(new Cesium.PrimitiveCollection());

    // Update the hash on any complete move of the camera
    viewer.camera.moveEnd.addEventListener(onMoveEnd);

    busy = false;
    viewer.scene.postRender.addEventListener(updateBusy);
    penumbra = null;
    hoveredFeature = null;
    selected = null;
    selectedTrack = null;
    lastSelectedPosition = null;
    viewer.scene.postRender.addEventListener(updatePenumbralLevel);
    viewer.scene.postRender.addEventListener(updateSelectedPosition);
    viewer.scene.postRender.addEventListener(repickParked);
    mousePosition = null;
    eventClockSet = false;
    viewer.clock.onTick.addEventListener(syncClockState);

    trackInput = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    trackInput.setInputAction(onMouseMove, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    trackInput.setInputAction(onGlobePress, Cesium.ScreenSpaceEventType.LEFT_DOWN);
    trackInput.setInputAction(endGlobeDrag, Cesium.ScreenSpaceEventType.LEFT_UP);
    hoveredWindowHandle = null;
    windowHandleDrag = null;
    shadowDrag = null;
    overGlobe = false;
    viewer.canvas.addEventListener('pointerenter', onPointerEnter);
    shadowLit = false;
    umbralShadowEntities = [];
    const removeNowHandleListener = onNowHandleChange(updateShadowLit);
    viewer.canvas.addEventListener('pointerleave', onMouseLeave);
    grabbing = false;
    viewer.canvas.addEventListener('pointerdown', onGrab);
    window.addEventListener('pointerup', onRelease);
    window.addEventListener('pointercancel', onRelease);
    updateCursor();

    return () => {
        undecorateToolbar();
        removeNowHandleListener();
        trackInput.destroy();
        trackInput = null;
        viewer.canvas.removeEventListener('pointerenter', onPointerEnter);
        viewer.canvas.removeEventListener('pointerleave', onMouseLeave);
        window.removeEventListener('pointerup', onRelease);
        window.removeEventListener('pointercancel', onRelease);
        hoveredIso = null;
        hoveredFeature = null;
        selected = null;
        selectedTrack = null;
        cancelFade();
        globeFade.destroy();
        globeFade = null;
        manyTracks.destroy();
        manyTracks = null;
        viewer.destroy();
        viewer = null;
        clockState.shown = false;
    };
}

function onMoveEnd() {
    if (!currentEvent || mode !== 'event') { return; }
    if (urlLoadHashSucceeded && !hasDeferredMoveEndFromUrlHashLoad) {
        hasDeferredMoveEndFromUrlHashLoad = true;
        return;
    }
    recordView(window.history.pushState);
}

// Record the event shown, with the camera and clock (the hash), in the URL: in a new history
// entry (pushState) or in place of the current one (replaceState)
function recordView(method) {
    method.call(
        window.history,
        currentEvent.iso,
        'EclipseTracks.org | ' + currentEvent.date_string + ' ' + currentEvent.type + ' Solar Eclipse',
        '?show=' + currentEvent.iso + viewHash()
    );
}

// The URL hash for the event shown (its camera and clock, running if it's only paused: see
// pauseClock()), or '' if none is
export function viewHash() {
    if (!viewer || !currentEvent) { return ''; }
    return '#' + viewerToHash(viewer, clockRunning());
}

// Unload the event shown, for showEvent() to load another. Neither mode unloads the other's
// things: they're only hidden (by applyModeLook()), so switching back costs nothing.
function clearEvent() {
    viewer.camera.cancelFlight();
    eventClockSet = false;
    endGlobeDrag();
    setHoveredWindowHandle(null);
    setHoveredFeature(null);
    setSelectedFeature(null);
    shadowLit = false;
    umbralShadowEntities = [];
    penumbra = null;
    pendingSetUp = null;
    eventLoads.clear();
    viewer.dataSources.removeAll(true);
    currentEvent = null;
    for (const layer of Object.values(layers)) {
        layer.load = null;
        layer.drawn?.destroy();
        layer.drawn = null;
    }
}

// The event's clock pauses while no one can see it run: while the tracks are shown, and
// while the side panel covers the globe (setGlobeCovered()). It's paused until every reason
// is gone, then carries on as it was (running, if it was started meanwhile).
const clockPauses = new Set();
let resumeAnimating = false;

function pauseClock(reason) {
    if (clockPauses.has(reason)) { return; }
    if (!clockPauses.size) {
        resumeAnimating = viewer.clock.shouldAnimate;
        viewer.clock.shouldAnimate = false;
    }
    clockPauses.add(reason);
}

function resumeClock(reason) {
    if (!clockPauses.delete(reason) || clockPauses.size) { return; }
    viewer.clock.shouldAnimate = resumeAnimating;
}

function startClock() {
    if (clockPauses.size) {
        resumeAnimating = true;
    } else {
        viewer.clock.shouldAnimate = true;
    }
}

// Whether the event's clock runs, or will once nothing pauses it
function clockRunning() {
    return clockPauses.size ? resumeAnimating : viewer.clock.shouldAnimate;
}

// The event's clock, for its controls (see clock.svelte.js): kept in step on each tick (each
// frame), once the event's set it up
let eventClockSet = false;
function syncClockState() {
    const clock = viewer.clock;
    clockState.shown = mode === 'event' && eventClockSet;
    if (!clockState.shown) { return; }
    clockState.playing = clockRunning();
    clockState.speed = clockSpeed;
    clockState.realTime = clockRealTime;
    clockState.multiplier = clock.multiplier;
    clockState.eventStart = eventSpan.start;
    clockState.eventEnd = eventSpan.end;
    clockState.windowStart = Cesium.JulianDate.toDate(clock.startTime).getTime();
    clockState.windowEnd = Cesium.JulianDate.toDate(clock.stopTime).getTime();
    clockState.now = Cesium.JulianDate.toDate(clock.currentTime).getTime();
    layers.umbralTrack.drawn?.setWindow(clockState.windowStart, clockState.windowEnd);
}

// Run or stop the event's clock. While something pauses it (see pauseClock()), it only
// will or won't run once nothing does. Run from its end, it starts over.
export function setClockPlaying(playing) {
    if (!viewer) { return; }
    const clock = viewer.clock;
    if (playing && Cesium.JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime)) {
        clock.currentTime = clock.startTime.clone();
    }
    if (clockPauses.size) {
        resumeAnimating = playing;
    } else {
        clock.shouldAnimate = playing;
    }
    syncClockState();
}

// The event's whole span (milliseconds since the epoch), set from its document. The clock's
// own start and stop (Cesium's names) are the window's start and end: the part of it the clock plays through, over and over (Cesium's
// LOOP_STOP range), and the timeline shows.
let eventSpan = { start: 0, end: 0 };

// The clock's speed (one of SPEEDS in clock.svelte.js: how fast the playhead crosses the
// timeline, whatever the window), and the timeline's width (pixels), which together with the
// window's length make the clock's multiple of real time (see crossingSeconds())
let clockSpeed = 1;
let clockRealTime = false; // or, instead, real time (multiplier 1)
let timelineWidth = 0;
function applyClockRate() {
    if (!viewer) { return; }
    const clock = viewer.clock;
    if (clockRealTime) {
        clock.multiplier = 1;
        return;
    }
    const windowSeconds = Cesium.JulianDate.secondsDifference(clock.stopTime, clock.startTime);
    if (windowSeconds > 0) { clock.multiplier = windowSeconds / crossingSeconds(clockSpeed, timelineWidth); }
}

// Set the event's clock's speed (see above)
export function setClockSpeed(speed) {
    if (!viewer || !(speed > 0)) { return; }
    clockSpeed = speed;
    applyClockRate();
    syncClockState();
}

// Run the event's clock at real time, or (`false`) at its speed again
export function setClockRealTime(realTime) {
    if (!viewer) { return; }
    clockRealTime = realTime;
    applyClockRate();
    syncClockState();
}

// The timeline's width, in pixels, as it changes (see ClockControls)
export function setClockTimelineWidth(width) {
    if (!viewer || !(width > 0) || width === timelineWidth) { return; }
    timelineWidth = width;
    applyClockRate();
    syncClockState();
}

// Narrow (or widen) the window of the event the clock plays through to start through end
// (milliseconds since the epoch: within the event, and at least MIN_WINDOW long, or as long
// as the event, if it's shorter). If the clock's time is outside it, it's moved to its
// middle; otherwise it stays. The clock's multiplier follows the window's length, so the
// playhead keeps its pace across the timeline.
export function setClockWindow(start, end, { record = true } = {}) {
    if (!viewer || !eventClockSet) { return; }
    const span = eventSpan.end - eventSpan.start;
    const length = Math.min(span, Math.max(MIN_WINDOW, end - start));
    start = Math.min(Math.max(start, eventSpan.start), eventSpan.end - length);
    end = start + length;
    const clock = viewer.clock;
    clock.startTime = Cesium.JulianDate.fromDate(new Date(start));
    clock.stopTime = Cesium.JulianDate.fromDate(new Date(end));
    const now = Cesium.JulianDate.toDate(clock.currentTime).getTime();
    if (now < start || now > end) {
        clock.currentTime = Cesium.JulianDate.fromDate(new Date((start + end) / 2));
    }
    applyClockRate();
    syncClockState();
    if (record) { recordWindowSoon(); }
}

// Record the window in the URL (see recordView()) once it's stopped changing for a moment
// (e.g. a drag's ended), in place of the current entry: windows aren't history
const RECORD_WINDOW_MS = 400;
let recordWindowTimer = null;
function recordWindowSoon() {
    clearTimeout(recordWindowTimer);
    const event = currentEvent;
    recordWindowTimer = setTimeout(() => {
        if (viewer && currentEvent === event && mode === 'event') { recordView(window.history.replaceState); }
    }, RECORD_WINDOW_MS);
}

// The window back to the whole event
function resetClockWindow() {
    const clock = viewer.clock;
    clock.startTime = Cesium.JulianDate.fromDate(new Date(eventSpan.start));
    clock.stopTime = Cesium.JulianDate.fromDate(new Date(eventSpan.end));
    applyClockRate();
}

// Move the event's clock's now to a time (milliseconds since the epoch), within its window
export function setClockNow(time) {
    if (!viewer) { return; }
    const clock = viewer.clock;
    const start = Cesium.JulianDate.toDate(clock.startTime).getTime();
    const end = Cesium.JulianDate.toDate(clock.stopTime).getTime();
    clock.currentTime = Cesium.JulianDate.fromDate(new Date(Math.min(end, Math.max(start, time))));
    syncClockState();
}

// Move the event's clock's now to a time anywhere in the event: within the window, the window stays
// put; outside it, the window moves (as long as it was) to be centred on the time, or as near
// as the event's ends allow
export function jumpClockNowTo(time) {
    if (!viewer || !eventClockSet) { return; }
    time = Math.min(eventSpan.end, Math.max(eventSpan.start, time));
    const clock = viewer.clock;
    const start = Cesium.JulianDate.toDate(clock.startTime).getTime();
    const end = Cesium.JulianDate.toDate(clock.stopTime).getTime();
    if (time < start || time > end) {
        const length = end - start;
        setClockWindow(time - length / 2, time + length / 2);
    }
    setClockNow(time);
}

// Whether the side panel covers the globe (the vertical layout's expanded panel)
export function setGlobeCovered(covered) {
    if (!viewer) { return; }
    if (covered) {
        pauseClock('covered');
    } else {
        resumeClock('covered');
    }
}

function setMode(next) {
    if (next === mode) { return; }
    mode = next;
    const timeless = mode === 'tracks';
    applyModeLook();
    updateGlobeHandles();
    // The event's clock pauses while it's hidden, and carries on when it's shown again
    if (timeless) {
        pauseClock('tracks');
    } else {
        resumeClock('tracks');
    }

    // Clicking a track opens its event (or selects it: see onTrackClick()); clicking an
    // event's feature selects the feature
    const input = viewer.screenSpaceEventHandler;
    const CLICK = Cesium.ScreenSpaceEventType.LEFT_CLICK;
    if (timeless) {
        setHoveredFeature(null);
        setSelectedFeature(null);
    }
    input.setInputAction(timeless ? onTrackClick : onEventClick, CLICK);
    updateCursor();
    viewer.forceResize(); // so Cesium's credits move into the space they leave
}

// What changes the globe's look between modes: its lighting, terrain (only if an event's
// on world terrain: see applyTerrain()) and the tracks shown
function applyModeLook() {
    const timeless = mode === 'tracks';
    viewer.scene.globe.enableLighting = !timeless;
    manyTracks.visible = timeless;
    for (const name of Object.keys(layers)) { showLayer(name); }
    applyTerrain();
}

// Fade the globe (and its atmosphere's glow, and what's drawn on it, but not the stars around
// it: see globe_fade.js) out, then apply a change to it (a change of terrain: see
// applyTerrain()), then fade it back in once its tiles have loaded (or after FADE_WAIT_MS,
// whichever is first; flying to an event keeps tiles loading). A change before anything has
// been shown, and changes for anyone preferring reduced motion, apply at once.
const FADE_OUT_MS = 100;
const FADE_IN_MS = 100;
const FADE_WAIT_MS = 1500;
let looked = false; // whether anything has been shown
let fade = null; // the fade under way: { timer, stopWaiting }
let globeFade = null;

function fadeTo(change) {
    cancelFade();
    if (!looked || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        looked = true;
        globeFade.fade(false, 0);
        change();
        return;
    }
    globeFade.fade(true, FADE_OUT_MS, 'ease-in');
    const current = fade = { timer: null, stopWaiting: null };
    current.timer = setTimeout(() => {
        change();
        const scene = viewer.scene;
        let frames = 0;
        const fadeIn = () => {
            current.stopWaiting();
            globeFade.fade(false, FADE_IN_MS, 'ease-out');
            if (fade === current) { fade = null; }
        };
        // Give the globe a couple of frames to start loading its new tiles before asking
        // whether they've all loaded
        const removeListener = scene.postRender.addEventListener(() => {
            if (++frames > 2 && scene.globe.tilesLoaded) { fadeIn(); }
        });
        current.timer = setTimeout(fadeIn, FADE_WAIT_MS);
        current.stopWaiting = () => {
            removeListener();
            clearTimeout(current.timer);
        };
    }, FADE_OUT_MS);
}

// Stop a fade under way, leaving the canvas as it is, and the change it was to make unmade
function cancelFade() {
    if (!fade) { return; }
    clearTimeout(fade.timer);
    fade.stopWaiting?.();
    fade = null;
}

// Show the given event (see eclipses.svelte.js for its shape), in 'event' mode. A new event
// replaces the one loaded: its layers load, its clock starts, and, with flyTo, the camera
// flies to it; otherwise the camera stays where it is (as when it was picked from the tracks
// on the globe), and the URL gets its hash once it's loaded. All of that waits, if the event
// finishes loading while the tracks are shown, until it's shown again. The event's feature
// under the mouse (see setHoveredFeature()) is highlighted and described to onHover (or null
// when the mouse leaves it); the one clicked (see setSelectedFeature()) stays highlighted,
// and is described to onSelect (or null when it's unselected), with where its tooltip
// belongs on the page to onSelectedMove. Returns whether the event was the one already
// loaded and set up (shown again as it was, so its view is the URL's).
export function showEvent(event, { flyTo = true, onHover = null, onSelect = null, onSelectedMove = null, onBusy: onBusyChange = null } = {}) {
    if (!viewer) { return false; }
    setOnBusy(onBusyChange);
    applyTerrain(); // in case it's the first thing shown (already in 'event' mode)
    onHoverFeature = onHover;
    onSelectFeature = onSelect;
    onSelectedFeatureMove = onSelectedMove;
    looked = true;
    setHovered(null);
    setSelectedTrack(null);
    // Back to the event already loaded: just show it again, with the camera where it is
    if (event === currentEvent) {
        setMode('event');
        if (!pendingSetUp) { return true; }
        // After the caller has recorded the event in the URL, which this then updates
        queueMicrotask(pendingSetUp);
        pendingSetUp = null;
        return false;
    }
    clearEvent();
    setMode('event');
    currentEvent = event;
    // The penumbral track's lines and the penumbral shadow's polygons, shown by zoom level
    if (event.has_penumbral_track || event.has_penumbral_shadow) {
        penumbra = { stepKm: null, level: null, shadows: [] };
    }
    // The hash the page was opened with is the first event's alone; if it's left before it
    // has loaded, the hash goes unused
    const hash = hasTriedToLoadUrlHash ? null : openingHash;
    hasTriedToLoadUrlHash = true;

    // Load the umbral track CZML into the viewer and set viewer camera/clock from hash if
    // necessary. Each shadow (if any: see SHADOW_LAYERS) is a separate, much larger compact
    // document (see sampled_polygon.js) loaded independently, so the track can appear first
    // on slow connections.
    // The track's document's clock (only its document packet: the track itself is drawn by
    // addUmbralTrack()), for the viewer's clock to follow (see below)
    const clockDataSource = new Cesium.CzmlDataSource();
    viewer.dataSources.add(clockDataSource);
    trackLoad(loadTrackCzml(event).then(czml => clockDataSource.load(czml.filter(packet => packet.id === 'document'))
        .then(() => czml)), 'umbralTrack').then(czml => {
        // Ignore loads that finish after the user has moved on to another event
        if (currentEvent !== event) { return; }
        addUmbralTrack(czml);
        const setUp = () => {
            if (currentEvent !== event || mode !== 'event') { return; }
            // The event's clock, now: Cesium would copy it from the CZML on a later tick,
            // after the view's been recorded
            clockDataSource.clock?.getValue(viewer.clock);
            eventSpan = {
                start: Cesium.JulianDate.toDate(viewer.clock.startTime).getTime(),
                end: Cesium.JulianDate.toDate(viewer.clock.stopTime).getTime(),
            };
            viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP;
            resetClockWindow();
            eventClockSet = true;
            if (hash) {
                urlLoadHashSucceeded = hashToViewer(viewer, hash);
                // The hash sets the camera and clock (which waits, if paused), and its window,
                // kept within the event
                if (urlLoadHashSucceeded) {
                    setClockWindow(Cesium.JulianDate.toDate(viewer.clock.startTime).getTime(),
                        Cesium.JulianDate.toDate(viewer.clock.stopTime).getTime(), { record: false });
                    if (clockPauses.size) {
                        resumeAnimating = viewer.clock.shouldAnimate;
                        viewer.clock.shouldAnimate = false;
                    }
                    recordView(window.history.replaceState);
                    return;
                }
            }
            startClock();
            if (flyTo) {
                // The hash is recorded when the flight ends (onMoveEnd())
                viewer.camera.flyTo({ destination: cameraPosition(czml) });
            } else {
                // The camera doesn't move, so record the hash now, in the event's entry
                recordView(window.history.replaceState);
            }
        };
        // Loaded after leaving for the tracks: set up when shown again
        if (mode === 'event') { setUp(); } else { pendingSetUp = setUp; }
    }).catch(err => {
        console.error('Unable to load umbral track for ' + event.iso + ': ' + err);
    });

    // The penumbra's limits (its track), where modeled: a plain CZML document, like the
    // umbral track's but with no clock
    if (event.has_penumbral_track) {
        loadLayer('penumbralTrack', () => {
            const czml = fetch(event.penumbral_track_path).then(response => {
                if (!response.ok) { throw new Error(response.url + ': ' + response.status); }
                return response.json();
            });
            // Its innermost bands go around the umbral track
            trackLoad(Promise.all([czml, loadTrackCzml(event)]), 'penumbralTrack').then(([czml, umbral]) => {
                if (currentEvent !== event) { return; }
                addPenumbralTrack(czml, umbralFillOf(umbral));
            }).catch(err => {
                console.warn('Unable to load penumbral track for ' + event.iso + ': ' + err);
            });
        });
    }

    for (const shadow of SHADOW_LAYERS) {
        if (!event[shadow.has]) { continue; }
        loadLayer(shadow.name, () => {
            const shadowDataSource = new Cesium.CzmlDataSource();
            trackLoad(fetch(event[shadow.path]).then(response => {
                if (!response.ok) { throw new Error(response.url + ': ' + response.status); }
                return response.arrayBuffer();
            }).then(buffer => {
                if (currentEvent !== event) { return; }
                const compact = decodeSampledPolygon(buffer); // packed or JSON
                // Loaded, but not added to the viewer: the shadow's drawn by MovingAreas
                return shadowDataSource.load(expandSampledPolygon(compact)).then(() => {
                    if (currentEvent !== event) { return; }
                    if (shadow.name === 'penumbralShadow') {
                        addPenumbralShadows(shadowDataSource, compact.stepKm);
                    } else {
                        umbralShadowEntities = shadowDataSource.entities.values.filter(entity => entity.polygon);
                        styleAreas(shadowDataSource, describeDraggableUmbra, areaHighlights.shadow, 'umbralShadow',
                            SHADOW_HIGHLIGHT_ALPHA);
                    }
                    setDrawn(shadow.name, new MovingAreas(viewer.scene, groundLayers[shadow.name], shadowDataSource));
                    if (shadow.name === 'umbralShadow') {
                        shadowLit = false;
                        updateShadowLit();
                    }
                });
            }), shadow.name).catch(err => {
                console.warn('Unable to load ' + shadow.label + ' for ' + event.iso + ': ' + err);
            });
        });
    }

    // The viewer's clock follows the most recently added data source, but only the umbral
    // track document defines a clock (covering every shadow), so track that one
    viewer.clockTrackedDataSource = clockDataSource;
}

// The width of an event's track lines (the umbral track's limits and central line, and the
// penumbral track's), in pixels, and their theme colours (set by createGlobe()), in place of
// the CZML's. Lines are never highlighted themselves (changing one makes Cesium redraw it,
// which is slow, and they're narrow targets anyway): each is part of a track's area, which
// is (see umbral_track.js and penumbral_track.js).
const TRACK_LINE_WIDTH = 3;
let trackLineColors = null;
// The colours an event's areas (the tracks' fills and the shadows) take, highlighted, in
// place of their own (black), keeping their opacity: dark shades of the theme colours of the
// tracks' lines, and a colour for every shadow
let areaHighlights = null;

// What the mouse can point at on an event (see setHoveredFeature()), by entity: the
// feature's own entity (the one it's known by when hovered or selected: several entities
// can be parts of one feature, as the umbral track's lines are of the track), its
// description (a function, as some change with the view), how to highlight it, and, for
// one that moves, a point that moves with it (a function of the time, giving a Cartesian3
// or, while it's off the Earth, undefined), for its selected tooltip to follow. The
// tracks aren't entities: the umbral track is known by its `feature`, and each of the
// penumbral track's bands by itself, each with a `show` of its own. Every feature has its
// layer's name (for hiding the layer to unhover and unselect them, and for featureAt()).
// { entity, label: () => ({ text, glyph }) (see describeUmbra()), highlight: on => void,
//   reference: (time => Cartesian3) | null,
//   layer?: string }
const features = new WeakMap();

// An area's colour: its own, or its highlight's, at its own opacity (or, highlighted, at
// its highlightAlpha, if it has one: the penumbral shadow's bands all highlight alike,
// at SHADOW_HIGHLIGHT_ALPHA)
function areaColor(area) {
    return area.highlighted ? area.highlight.withAlpha(area.highlightAlpha ?? area.alpha)
        : area.color.withAlpha(area.alpha);
}

// Make an area (a polygon) highlightable (see setHoveredFeature()): its colour, while
// highlighted, becomes the given one, at the area's own opacity. Returns its state, whose
// alpha may be changed (then applyAreaColor()).
function styleArea(entity, label, highlight, layer) {
    const color = entity.polygon.material?.color?.getValue(Cesium.JulianDate.now()) ?? Cesium.Color.BLACK;
    const area = {
        color: Cesium.Color.clone(color),
        highlight,
        alpha: color.alpha,
        highlighted: false,
        material: null,
    };
    area.material = new Cesium.ColorMaterialProperty(areaColor(area));
    entity.polygon.material = area.material;
    // A moving area's reference point: the middle of its outline (as the file gives it)
    const outline = entity.polygon.hierarchy;
    features.set(entity, {
        entity,
        label: typeof label === 'function' ? label : () => label,
        highlight: on => {
            area.highlighted = on;
            applyAreaColor(area);
        },
        reference: outline.isConstant ? null : time => middle(outline.getValue(time)?.positions),
        layer,
    });
    return area;
}

// The middle of some positions (on the ellipsoid), or undefined if there are none
function middle(positions) {
    if (!positions?.length) { return undefined; }
    const sum = new Cesium.Cartesian3();
    for (const p of positions) { Cesium.Cartesian3.add(sum, p, sum); }
    return viewer.scene.globe.ellipsoid.scaleToGeodeticSurface(sum, sum);
}

function applyAreaColor(area) {
    area.material.color = areaColor(area);
}

// The umbral track (see umbral_track.js), from its document: one feature, its fill and its
// lines (to make it easier to point at), highlighted as its fill
function addUmbralTrack(czml) {
    const layer = layers.umbralTrack;
    const track = new UmbralTrack(viewer.scene, groundLayers.umbralTrack, czml, {
        highlight: areaHighlights.track,
        limitColor: trackLineColors.limit,
        centralColor: trackLineColors.central,
        lineWidth: TRACK_LINE_WIDTH,
        marksParent: windowMarks,
    });
    features.set(track.feature, {
        entity: track.feature,
        label: describeUmbra,
        highlight: on => track.setHighlighted(on),
        reference: null,
        layer: 'umbralTrack',
    });
    setDrawn('umbralTrack', track);
    updateGlobeHandles();
    // The umbral shadow can be dragged now (where the track has an axis): its tooltips, if
    // it's already selected or hovered, say so (see describeDraggableUmbra())
    refreshLabels();
}

// Tooltips' descriptions, again, for what's selected and hovered (where what they say has
// changed)
function refreshLabels() {
    if (selected) { onSelectFeature?.(features.get(selected.entity)?.label() ?? null); }
    reportHovered();
}

// Every polygon of a data source, as an area (see styleArea())
function styleAreas(dataSource, label, highlight, layer, highlightAlpha) {
    for (const entity of dataSource.entities.values) {
        if (entity.polygon) {
            const area = styleArea(entity, label, highlight, layer);
            if (highlightAlpha !== undefined) { area.highlightAlpha = highlightAlpha; }
        }
    }
}

// The penumbral track's lines (see the scraper's penumbral_track_czml()) and the penumbral
// shadow's polygons (penumbral_shadow_compact()) mark every 5% of eclipse magnitude, but only
// as many are shown as the view has room for: every one, every 2nd (10%) or every 4th (20%,
// the fewest shown, however far away the camera is). Lines and polygons are shown at the
// same magnitudes, so every polygon is edged by lines (as it moves) and every line edges a
// polygon. They're kept at least MIN_LINE_GAP_PX apart, judged from how far apart (stepKm)
// this event's 5% steps are, and how many metres a pixel covers where the camera looks (at
// the middle of the view; oblique views squeeze lines closer than that, but this is near
// enough). A finer level needs a little more room than it takes to stay at one, so they
// don't flicker between levels at the threshold.
//
// The file's polygons are whole contours, nested. Each is shown as a band instead: its
// contour with the next one shown inside it cut out as a hole, so bands don't overlap, and
// highlighting one (or pointing at it) is just that band. The holes depend on the level, so
// they're made here, on the fly, from the vertices the file already has (an inner contour's
// vertices are both its own outline and its outer neighbour's hole): no bigger a file, and
// little more work than before (the moving polygons are rebuilt whenever the time changes
// anyway: see moving_areas.js; and a band has less area to fill than a whole contour).
//
// The bands deepen toward the umbra in steps. The opacity in the file is what each polygon
// would add at the coarsest level (every 20%), stacked; each band gets the opacity of that
// stack where it is, so the shading at any magnitude is the same at every level (but for
// its steps).
const PENUMBRAL_LEVELS = [5, 10, 20];
const MIN_LINE_GAP_PX = 40;
const LEVEL_HYSTERESIS = 1.2;
const SHADOW_ALPHA_LEVEL = 20;
// The penumbral track's bands (see penumbral_track.js): the penumbral shadow's black and
// opacity
const PENUMBRAL_TRACK_FILL_RGBA = [0, 0, 0, 32];
// Every shadow area (the umbral shadow, and every penumbral band, the track's and the
// shadow's) highlights alike: in the shadow highlight, at this opacity (a little under the
// umbral shadow's own, 160/255: UMBRAL_SHADOW_RGBA in the scraper's common.py)
const SHADOW_HIGHLIGHT_ALPHA = 0.5;
// { stepKm, level, shadows: [{ entity, magnitude, area, alpha, contour, label }] (outermost
// first) }, for an event with a penumbral track or shadow (set by showEvent()); the track
// itself is the penumbralTrack layer's
let penumbra = null;

// The penumbral track (see penumbral_track.js), from its document and the umbral track's
// fill outline (Cartesian3s, or null), at the level shown. Each band is a feature (known by
// itself: see `features`).
function addPenumbralTrack(czml, umbralFill) {
    if (!penumbra) { return; }
    const layer = layers.penumbralTrack;
    const track = new PenumbralTrack(viewer.scene, groundLayers.penumbralTrack, czml, umbralFill, {
        levels: PENUMBRAL_LEVELS,
        lineColor: trackLineColors.penumbral,
        lineWidth: TRACK_LINE_WIDTH,
        fill: Cesium.Color.fromBytes(...PENUMBRAL_TRACK_FILL_RGBA),
        highlight: areaHighlights.shadow.withAlpha(SHADOW_HIGHLIGHT_ALPHA),
        alphaLevel: SHADOW_ALPHA_LEVEL,
    });
    for (const band of track.bands) {
        features.set(band, {
            entity: band,
            label: () => describePenumbra(band.magnitude, band.upTo),
            highlight: on => track.setHighlighted(band, on),
            reference: null,
            layer: 'penumbralTrack',
        });
    }
    penumbra.stepKm ??= track.stepKm;
    setDrawn('penumbralTrack', track);
    penumbra.level = null; // to apply the level to it
    updatePenumbralLevel();
}

// Feature descriptions, for their tooltips: { text, glyph } (glyph: EclipseGlyph's props).
// Coverage is the eclipse's magnitude: how much of the Sun's diameter the Moon covers.

// The umbra's coverage, as [least, greatest] percent (100 where it's total), from the
// umbral track's Moon/Sun diameter ratio (see umbral_track.js), or null. Rounded down, so
// it's only ever 100 where it's total (a hybrid's 0.997 is 99).
function umbralCoverage() {
    const ratio = layers.umbralTrack.drawn?.diameterRatio;
    return ratio ? ratio.map(r => Math.min(100, Math.floor(r * 100))) : null;
}

// The umbral track's and shadow's: the event type's symbol, and the umbra's coverage (a
// range for a hybrid eclipse, total in part; otherwise the greatest), on a line of its own
// The umbral shadow's: the umbra's, and, where it can be dragged (see grabShadow()), saying so
function describeDraggableUmbra() {
    return { ...describeUmbra(), grab: !!layers.umbralTrack.drawn?.hasAxis };
}

function describeUmbra() {
    const type = currentEvent?.type ?? null;
    const coverage = umbralCoverage();
    const [least, greatest] = coverage ?? [];
    const percent = !coverage ? null : type === 'hybrid' && least !== greatest ? `${least}–${greatest}` : `${greatest}`;
    // The umbra where it's total; the antumbra (the shadow past the umbra's tip) where the
    // Moon's too small to cover the Sun
    const shadow = { total: 'umbra', annular: 'antumbra', hybrid: 'antumbra/umbra' }[type];
    const name = shadow ? `Central shadow (${shadow})` : 'Central shadow';
    return {
        text: percent ? `${name}\n${percent}% Coverage` : name,
        glyph: type ? { type } : null,
    };
}

// A penumbral band's (of the track or the shadow), from the magnitude (percent) of its outer
// edge to its inner edge's (null for the innermost band: up to the umbra), with a partial
// eclipse at its middle
function describePenumbra(from, to) {
    const upTo = to ?? umbralCoverage()?.[0] ?? null;
    return {
        text: `Partial shadow (penumbra)\n${upTo === null ? `${from}%+` : `${from}–${upTo}%`} Coverage`,
        glyph: { magnitude: (from + (upTo ?? from)) / 200 },
    };
}

// The umbral track's fill outline (Cartesian3s), from its document, or null
function umbralFillOf(czml) {
    const degrees = czml?.find(packet => packet.id?.startsWith('track_length_fill_'))
        ?.polygon?.positions?.cartographicDegrees;
    return degrees ? Cesium.Cartesian3.fromDegreesArrayHeights(degrees) : null;
}

function addPenumbralShadows(dataSource, stepKm) {
    if (!penumbra) { return; }
    for (const entity of dataSource.entities.values) {
        if (!entity.polygon) { continue; }
        const magnitude = Number(entity.id.match(/^penumbral_shadow_m(\d+)_/)?.[1] ?? 0);
        // The band's description depends on the level (see showPenumbralBands())
        const shadow = { entity, magnitude, contour: entity.polygon.hierarchy, upTo: null };
        shadow.area = styleArea(entity, () => describePenumbra(shadow.magnitude, shadow.upTo),
            areaHighlights.shadow, 'penumbralShadow');
        shadow.alpha = shadow.area.alpha;
        penumbra.shadows.push(shadow);
    }
    penumbra.shadows.sort((a, b) => a.magnitude - b.magnitude);
    penumbra.stepKm ??= stepKm ?? null;
    penumbra.level = null;
    updatePenumbralLevel();
}

const scratchCenter = new Cesium.Cartesian2();
const scratchTarget = new Cesium.Cartesian3();
const scratchPixel = new Cesium.Cartesian2();

function updatePenumbralLevel() {
    if (!penumbra || mode !== 'event') { return; }
    const current = penumbra.level;
    let level = PENUMBRAL_LEVELS[PENUMBRAL_LEVELS.length - 1];
    if (penumbra.stepKm) {
        const scene = viewer.scene;
        const camera = scene.camera;
        const canvas = scene.canvas;
        Cesium.Cartesian2.fromElements(canvas.clientWidth / 2, canvas.clientHeight / 2, scratchCenter);
        const target = camera.pickEllipsoid(scratchCenter, scene.globe.ellipsoid, scratchTarget);
        const distance = target ? Cesium.Cartesian3.distance(camera.positionWC, target)
            : camera.positionCartographic.height;
        const metresPerPixel = camera.frustum.getPixelDimensions(
            scene.drawingBufferWidth, scene.drawingBufferHeight, distance, scene.pixelRatio, scratchPixel
        ).x;
        const stepPx = (penumbra.stepKm * 1000) / metresPerPixel;
        level = PENUMBRAL_LEVELS.find(percent => {
            const gapPx = (stepPx * percent) / PENUMBRAL_LEVELS[0];
            return gapPx >= MIN_LINE_GAP_PX * (current && percent < current ? LEVEL_HYSTERESIS : 1);
        }) ?? level;
    }
    if (level === current) { return; }
    penumbra.level = level;
    layers.penumbralTrack.drawn?.setLevel(level);
    showPenumbralBands(level);
    // Features no longer shown are no longer hovered or selected; bands shown may have
    // changed, and their descriptions with them
    if (selected && !selected.entity.show) {
        setSelectedFeature(null);
    } else if (selected) {
        onSelectFeature?.(features.get(selected.entity).label());
    }
    if (hoveredFeature && !hoveredFeature.show) {
        setHoveredFeature(null);
    } else {
        reportHovered();
    }
}

// Show the penumbral shadow's contours at a level as bands (see above)
function showPenumbralBands(level) {
    const shown = penumbra.shadows.filter(shadow => shadow.magnitude % level === 0);
    for (const shadow of penumbra.shadows) { shadow.entity.show = false; }
    const alphas = shown.map(({ magnitude, alpha }) => 1 - (1 - alpha) ** ((magnitude + level) / SHADOW_ALPHA_LEVEL));
    shown.forEach((shadow, i) => {
        const inner = shown[i + 1];
        const { entity, magnitude, area } = shadow;
        entity.show = true;
        entity.polygon.hierarchy = inner ? bandHierarchy(shadow.contour, inner.contour) : shadow.contour;
        area.alpha = alphas[i];
        area.highlightAlpha = SHADOW_HIGHLIGHT_ALPHA;
        applyAreaColor(area);
        shadow.upTo = inner?.magnitude ?? null;
    });
}

// A polygon's hierarchy (a property of the time) for the band between two contours (their
// hierarchy properties, from the file): the outer minus the inner (see shadow_band.js)
// while the inner is on the Earth (a contour's vertices exist only then: Cesium leaves out
// the rest), and just the outer otherwise
function bandHierarchy(outer, inner) {
    return new Cesium.CallbackProperty(time => {
        const hierarchy = outer.getValue(time);
        if (!(hierarchy?.positions.length >= 3)) { return undefined; }
        const hole = inner.getValue(time)?.positions;
        if (!(hole?.length >= 3)) { return hierarchy; }
        return band(hierarchy.positions, hole, viewer.scene.globe.ellipsoid);
    }, false);
}

// Where to fly to for an event: 10,000 km above the middle of its central line (from its
// umbral track CZML), or, for a non-central eclipse, which has none, of its northern limit
function cameraPosition(czml) {
    const packet = czml.find(p => p.id?.startsWith('track_central_line_'))
        ?? czml.find(p => p.id?.startsWith('track_north_line_'));
    const degrees = packet.polyline.positions.cartographicDegrees;
    const points = degrees.length / 3;
    const middle = Math.min(Math.round(points / 2), points - 1) * 3;
    return Cesium.Cartesian3.fromDegrees(degrees[middle], degrees[middle + 1], 10000000.0);
}

// Show the tracks of all the given events at once, in place of anything else shown (in
// 'tracks' mode). Called again with a new list, only what's shown changes: tracks are built
// a century at a time, the first time any of them is wanted, and kept (see many_tracks.js).
// A track clicked is opened (onOpen hears its iso); without hovering, a track tapped is
// selected instead (onSelect hears its iso, or null when it's unselected, and
// onSelectedMove where its tooltip belongs on the page: see setSelectedTrack()).
export function showTracks(events, { onOpen = null, onSelect = null, onSelectedMove = null, onHover = null, onBusy: onBusyChange = null } = {}) {
    if (!viewer) { return; }
    onOpenTrack = onOpen;
    onSelectTrack = onSelect;
    onSelectedFeatureMove = onSelectedMove;
    onHoverTrack = onHover;
    setOnBusy(onBusyChange);
    if (mode !== 'tracks') {
        // Leave the camera where it is, even mid-flight to the event
        viewer.camera.cancelFlight();
        setMode('tracks');
    }
    looked = true;
    if (hoveredIso && !events.some(event => event.iso === hoveredIso)) { setHovered(null); }
    if (selectedTrack && !events.some(event => event.iso === selectedTrack.iso)) { setSelectedTrack(null); }
    manyTracks.show(events);
}

// Whether the globe is busy: in 'tracks' mode, whether tracks are still being loaded or
// built; in 'event' mode, whether the event's layers shown are still being downloaded or
// loaded (see eventLoads), or their geometry built (see pending()). Checked after each
// frame; onBusy hears of changes. It only stops being busy after IDLE_FRAMES frames in a
// row with nothing to do, as there can be a frame or two between one step and the next
// (between a document loading and its geometry being started). Each of the event's layers
// is tracked the same way, for its toggle (see layerLoading in layers.svelte.js): loading
// while it's shown and its loads or geometry aren't done.
const IDLE_FRAMES = 10;
let idleFrames = 0;
const layerIdleFrames = {};
function updateBusy() {
    const working = mode === 'tracks' ? manyTracks.busy
        : eventLoads.size > 0
            || pending(viewer.scene.primitives) || pending(viewer.scene.groundPrimitives);
    idleFrames = working ? 0 : idleFrames + 1;
    for (const name of LAYER_ORDER) {
        const loading = mode === 'event' && layers[name].visible
            && ([...eventLoads.values()].includes(name) || pending(groundLayers[name]));
        layerIdleFrames[name] = loading ? 0 : (layerIdleFrames[name] ?? 0) + 1;
        const now = loading || (layerLoading[name] && layerIdleFrames[name] < IDLE_FRAMES);
        if (now !== layerLoading[name]) { layerLoading[name] = now; }
    }
    const now = working || (busy && idleFrames < IDLE_FRAMES);
    if (now === busy) { return; }
    busy = now;
    onBusy?.(busy);
}

// Hand who hears whether the globe is busy over to a mode, telling them where it stands
function setOnBusy(listener) {
    if (listener === onBusy) { return; }
    onBusy = listener;
    onBusy?.(busy);
}

// The event's loads under way (promise => the layer it's for: see trackLoad())
const eventLoads = new Map();

// Count a load toward the event, and its layer, being busy until it settles; returns it
function trackLoad(promise, layer) {
    eventLoads.set(promise, layer);
    const done = () => eventLoads.delete(promise);
    promise.then(done, done);
    return promise;
}

// Whether a primitive (or any in a collection of them, as nested as they are, but not in a
// hidden one: a hidden layer's) is still being built. Primitives built at once (the moving
// shadows: see moving_areas.js) don't count.
function pending(primitive) {
    if (!primitive) { return false; }
    if (primitive instanceof Cesium.PrimitiveCollection) {
        if (!primitive.show) { return false; }
        for (let i = 0; i < primitive.length; i++) {
            if (pending(primitive.get(i))) { return true; }
        }
        return false;
    }
    return primitive.asynchronous !== false && primitive.ready === false;
}

// The iso of the track at a point on the screen, if any
function trackAt(position) {
    if (mode !== 'tracks' || !position) { return null; }
    return manyTracks.pick(position);
}

// The event's feature (by what it's known by: see `features`) at a point on the screen, if
// any: whatever's drawn on top there (see LAYER_ORDER)
function featureAt(position) {
    if (mode !== 'event' || !position) { return null; }
    return pickedFeature(viewer.scene.pick(position));
}

// The feature something picked belongs to (see featureAt()), if any
function pickedFeature(picked) {
    const band = layers.penumbralTrack.drawn?.bandAt(picked);
    if (band) { return band; }
    if (layers.umbralTrack.drawn?.owns(picked)) { return layers.umbralTrack.drawn.feature; }
    const entity = picked?.id;
    return entity instanceof Cesium.Entity ? features.get(entity)?.entity ?? null : null;
}

// Picking renders the scene, so mouse moves are picked at most once per frame: the track
// under the mouse in 'tracks' mode, or the event's feature in 'event' mode. The mouse's last
// position on the globe is kept (until it leaves), to pick again while it's still, as what's
// under it moves (see repickParked()).
//
// Cesium hears the mouse move anywhere on the page (so a drag carries on off the globe), but
// only moves over the globe itself pick: not over what's laid over it (the toolbar and its
// panels, the range column, the clock's controls, the collapse button...), which
// would otherwise highlight what's beneath them.
let pendingMove = null;
let mousePosition = null;
let overGlobe = false;
function onPointerEnter() {
    overGlobe = true;
    updateGlobeHandles();
}
function onMouseMove({ endPosition }) {
    if (overGlobe) { mousePosition = Cesium.Cartesian2.clone(endPosition, mousePosition ?? undefined); }
    if (windowHandleDrag) {
        dragWindowHandleTo(endPosition);
        return;
    }
    if (shadowDrag) {
        dragShadowTo(endPosition);
        return;
    }
    if (!overGlobe) { return; }
    pickAt(endPosition);
}

function pickAt(position) {
    const scheduled = pendingMove !== null;
    pendingMove = Cesium.Cartesian2.clone(position);
    if (scheduled) { return; }
    requestAnimationFrame(() => {
        const position = pendingMove;
        pendingMove = null;
        if (!viewer) { return; }
        // Without hovering, this is a touch dragging the globe: nothing's hovered (only what's
        // tapped is highlighted, one thing at a time)
        if (noHover.matches) { return; }
        if (mode === 'tracks') {
            setHovered(trackAt(position));
        } else if (mode === 'event' && !windowHandleDrag && !shadowDrag) {
            // One of the window's handles (see below), over everything, or else a feature
            const handle = windowHandleUnder(position);
            setHoveredWindowHandle(handle);
            setHoveredFeature(handle === null ? featureAt(position) : null);
        }
    });
}

// After each frame: with the mouse still on the globe, what's under it changes as the
// shadows animate, or the camera moves on its own (flying, or drifting after a drag), so
// it's picked again, at most every REPICK_MS, while the clock's time or the camera's view
// has changed since it last was
const REPICK_MS = 100;
let lastRepick = 0;
const repickedTime = new Cesium.JulianDate();
const repickedView = new Cesium.Matrix4();
function repickParked() {
    if (!viewer || !mousePosition || pendingMove || noHover.matches) { return; }
    const now = performance.now();
    if (now - lastRepick < REPICK_MS) { return; }
    const time = viewer.clock.currentTime;
    const view = viewer.scene.camera.viewMatrix;
    if (Cesium.JulianDate.equals(time, repickedTime) && Cesium.Matrix4.equals(view, repickedView)) { return; }
    lastRepick = now;
    Cesium.JulianDate.clone(time, repickedTime);
    Cesium.Matrix4.clone(view, repickedView);
    pickAt(mousePosition);
}

// Clicking an event's feature selects it, or, if it's selected already, unselects it;
// clicking anywhere else unselects any. Clicking the umbral track also takes the event's
// clock to when the umbral shadow's centred on the point of its central line nearest the
// click (where its document says: see UmbralTrack.timeNear()), playing or paused as it was.
function onEventClick({ position }) {
    // Pressing a window handle drags it (see below): it's not a click
    if (windowHandleUnder(position) !== null) { return; }
    // Nor is letting go of the umbral shadow, dragged
    if (shadowDragged) { return; }
    const entity = featureAt(position);
    setSelectedFeature(entity && entity !== selected?.entity ? entity : null, position);
    const track = layers.umbralTrack.drawn;
    if (entity && entity === track?.feature) {
        const time = track.timeNear(surfaceAt(position));
        if (time !== null) { jumpClockNowTo(time); }
    }
}

// Leaving the globe (for the side panel, or anything laid over the globe) leaves any track or
// feature (but not a handle being dragged)
function onMouseLeave() {
    overGlobe = false;
    pendingMove = null;
    mousePosition = null;
    if (!viewer) { return; }
    if (!windowHandleDrag) { setHoveredWindowHandle(null); }
    setHovered(null);
    if (!shadowDrag) { setHoveredFeature(null); }
    updateGlobeHandles();
}

// The globe's cursor: it's grabbed to move the camera (grabbing while it's held), and
// pointing over a track or an event's feature (clicking it does something), unless it's held
let grabbing = false;
function updateCursor() {
    if (!viewer) { return; }
    const over = mode === 'tracks' ? hoveredIso : hoveredFeature;
    viewer.canvas.style.cursor = grabbing || windowHandleDrag || shadowDrag ? 'grabbing'
        : hoveredWindowHandle !== null || shadowHovered() ? 'grab' : over ? 'pointer' : 'grab';
}

// The globe's handles (see clock.svelte.js for the words): the window handles and, as a now
// handle, the umbral shadow, all dragged with the camera staying put.
//
// The window handles: while the mouse is over the globe (not over anything laid over it), or
// one's dragged, or always without a mouse (nothing hovers to bring them up), the umbral track's marks of the window's ends are handles (see
// UmbralTrack.setHandles()), to drag along the track, moving the window's end with them
// (where the umbra reaches, or leaves, the central line at the point nearest the mouse: see
// UmbralTrack.endTimeNear()). The range column's handle for the same end lights up with its
// handle here (see globeWindowHandles).
let hoveredWindowHandle = null; // the end (0: the window's start, 1: its end) or null
let windowHandleDrag = null; // { end, offset (ms: from the mouse's time to the end's, as grabbed) }

// The window handle at a point on the screen (its end, or null): on it, or within
// HANDLE_SLOP pixels of it (TOUCH_HANDLE_SLOP, without a mouse: a finger's less exact), as
// they're thin, seen from afar
const HANDLE_SLOP = 6;
const TOUCH_HANDLE_SLOP = 14;
function windowHandleUnder(position) {
    const track = layers.umbralTrack.drawn;
    const point = track && surfaceAt(position);
    if (!point) { return null; }
    const scene = viewer.scene;
    const metersPerPixel = scene.camera.getPixelSize(new Cesium.BoundingSphere(point, 0),
        scene.drawingBufferWidth, scene.drawingBufferHeight);
    return track.handleAt(point, (noHover.matches ? TOUCH_HANDLE_SLOP : HANDLE_SLOP) * metersPerPixel);
}

function setHoveredWindowHandle(end) {
    if (end === hoveredWindowHandle) { return; }
    hoveredWindowHandle = end;
    updateGlobeHandles();
}

// Show the globe's handles as they are, and say so (to the range column and the timeline)
function updateGlobeHandles() {
    const track = layers.umbralTrack.drawn;
    const dragged = windowHandleDrag?.end ?? null;
    track?.setHandles(mode === 'event' && (overGlobe || dragged !== null || noHover.matches), hoveredWindowHandle, dragged);
    globeWindowHandles.hovered = hoveredWindowHandle;
    globeWindowHandles.dragging = dragged;
    const shadowHeld = !!shadowDrag;
    setNowHandle('globe', 'hovered', shadowHovered() && !shadowHeld);
    setNowHandle('globe', 'dragging', shadowHeld);
    updateShadowLit();
    updateCursor();
}

// The umbral shadow's entities (its areas: see MovingAreas), once loaded
let umbralShadowEntities = [];

// The umbral shadow is lit (highlighted, and outlined like the track's lines) while any now
// handle is hovered or dragged: itself, or the timeline's or the range column's (but only
// hovering it on the globe shows its tooltip: see setHoveredFeature())
let shadowLit = false;
function updateShadowLit() {
    if (!viewer) { return; }
    const lit = mode === 'event' && (nowHandle.hovered !== null || nowHandle.dragging !== null || shadowHovered());
    if (lit !== shadowLit) {
        shadowLit = lit;
        for (const entity of umbralShadowEntities) { applyHighlight(entity); }
    }
    layers.umbralShadow.drawn?.setOutline(lit ? umbralShadowEntities : [], trackLineColors.central, TRACK_LINE_WIDTH);
}

// Pressing a window handle, or the umbral shadow, grabs it: the one hovered or, without a
// mouse (nothing's hovered), the one pressed
function onGlobePress({ position }) {
    shadowDragged = false;
    if (mode !== 'event' || !eventClockSet) { return; }
    const end = noHover.matches ? windowHandleUnder(position) : hoveredWindowHandle;
    if (end === null) {
        grabShadow(position, noHover.matches ? featureAt(position) : hoveredFeature);
        return;
    }
    const time = layers.umbralTrack.drawn?.endTimeNear(surfaceAt(position), end);
    if (time == null) { return; }
    const endTime = end === 0 ? clockState.windowStart : clockState.windowEnd;
    windowHandleDrag = { end, offset: endTime - time };
    viewer.scene.screenSpaceCameraController.enableInputs = false;
    updateGlobeHandles();
}

// Dragged past the other end's handle, the window handles swap (as the range column's do):
// the one dragged becomes the other end's, and the other stays where it is, as the end it
// now is. Where the marks are crossed already (a window shorter than the umbra takes to
// pass), they don't, until they're uncrossed.
function dragWindowHandleTo(position) {
    const track = layers.umbralTrack.drawn;
    const point = surfaceAt(position);
    // When an end would be for its mark to be at the mouse (as grabbed)
    const endTimeAtMouse = end => {
        const time = track?.endTimeNear(point, end);
        return time == null ? null : time + windowHandleDrag.offset;
    };
    const { windowStart, windowEnd } = clockState;
    const { end } = windowHandleDrag;
    const other = 1 - end;
    // When the dragged end would be for its mark to be where the other end's is
    const otherAsThis = track?.endTimeAs(end === 0 ? windowEnd : windowStart, other, end) ?? null;
    const crossed = otherAsThis !== null && (end === 0 ? windowStart > otherAsThis : windowEnd < otherAsThis);
    const past = crossed || otherAsThis === null ? null : endTimeAtMouse(other);
    if (past !== null && (end === 0 ? past > windowEnd : past < windowStart)) {
        windowHandleDrag.end = other;
        if (end === 0) {
            setClockWindow(otherAsThis, Math.max(Math.min(past, eventSpan.end), otherAsThis + MIN_WINDOW));
        } else {
            setClockWindow(Math.min(Math.max(past, eventSpan.start), otherAsThis - MIN_WINDOW), otherAsThis);
        }
        updateGlobeHandles();
        return;
    }
    const time = endTimeAtMouse(end);
    if (time === null) { return; }
    if (end === 0) {
        setClockWindow(Math.min(Math.max(time, eventSpan.start), windowEnd - MIN_WINDOW), windowEnd);
    } else {
        setClockWindow(windowStart, Math.max(Math.min(time, eventSpan.end), windowStart + MIN_WINDOW));
    }
}

// The umbral shadow, a now handle, where the umbral track's document says when it's where
// (see UmbralTrack.timeNear()): dragged, the clock paused, it follows the mouse along the
// central line (keeping where it was grabbed), now staying within the window. Letting go of
// it, dragged, isn't a click.
let shadowDrag = null; // { offset (ms: from the mouse's time to now, as grabbed) }
let shadowDragged = false; // whether the last press dragged the shadow

// Whether a feature is the umbral shadow, and it can be dragged
function draggableShadow(feature) {
    return mode === 'event' && !!feature && features.get(feature)?.layer === 'umbralShadow'
        && !!layers.umbralTrack.drawn?.hasAxis;
}

// Whether the mouse is over the umbral shadow, and it can be dragged
function shadowHovered() {
    return draggableShadow(hoveredFeature);
}

// Grab the umbral shadow, pressed at a point on the screen (`feature`: what's there)
function grabShadow(position, feature) {
    if (!draggableShadow(feature)) { return; }
    const time = layers.umbralTrack.drawn.timeNear(surfaceAt(position));
    if (time === null) { return; }
    shadowDrag = { offset: clockState.now - time };
    pauseClock('dragging');
    viewer.scene.screenSpaceCameraController.enableInputs = false;
    updateGlobeHandles();
}

function dragShadowTo(position) {
    const time = layers.umbralTrack.drawn?.timeNear(surfaceAt(position));
    if (time == null) { return; }
    shadowDragged = true;
    setClockNow(time + shadowDrag.offset);
}

// Let go of whatever's dragged on the globe
function endGlobeDrag() {
    if (!windowHandleDrag && !shadowDrag) { return; }
    windowHandleDrag = null;
    if (shadowDrag) {
        shadowDrag = null;
        if (viewer) { resumeClock('dragging'); }
    }
    if (!viewer) { return; }
    viewer.scene.screenSpaceCameraController.enableInputs = true;
    if (overGlobe) {
        updateGlobeHandles();
        if (mousePosition) { pickAt(mousePosition); }
    } else {
        // Let go off the globe: nothing's hovered
        hoveredWindowHandle = null;
        setHoveredFeature(null);
        updateGlobeHandles();
    }
}

function onGrab() {
    grabbing = true;
    updateCursor();
}
function onRelease() {
    endGlobeDrag();
    if (!grabbing) { return; }
    grabbing = false;
    updateCursor();
}

// Clicking a track opens its event. Without hovering, tapping one selects it instead, or, if
// it's selected already, unselects it; tapping anywhere else unselects any.
function onTrackClick({ position }) {
    const iso = trackAt(position);
    if (noHover.matches) {
        setSelectedTrack(iso && iso !== selectedTrack?.iso ? iso : null, position);
    } else if (iso) {
        onOpenTrack?.(iso);
    }
}

// The track highlighted on the globe: the one hovered there, or else the one hovered in the
// list of matching tracks (see setListedTrack()), or else the selected one
function highlightTracks() {
    manyTracks?.highlight(hoveredIso ?? listedIso ?? selectedTrack?.iso ?? null);
}

// Highlight a track (by iso; null for none) for its row in the list of matching tracks
// (see MatchingList), hovered: only highlighted, with no tooltip
let listedIso = null;
export function setListedTrack(iso) {
    if (iso === listedIso) { return; }
    listedIso = iso;
    if (viewer) { highlightTracks(); }
}

// Highlight a track by iso (null for none), or, while none is, the selected one
function setHovered(iso) {
    if (iso === hoveredIso) { return; }
    hoveredIso = iso;
    highlightTracks();
    updateCursor();
    onHoverTrack?.(iso);
}

// Select a track by iso (null for none), tapped at a point on the screen: it stays
// highlighted, and its tooltip stays where it was tapped (moving with the camera), until
// it's unselected. Only one is selected at a time. onSelectTrack hears its iso, and
// onSelectedFeatureMove (shared with an event's selected feature, as only one mode's shown
// at a time) where its tooltip belongs (see updateSelectedPosition()).
let onSelectTrack = null;
let selectedTrack = null; // { iso, point: Cartesian3 | undefined }

function setSelectedTrack(iso, position) {
    if (iso === (selectedTrack?.iso ?? null)) { return; }
    selectedTrack = iso ? { iso, point: (position && surfaceAt(position)) ?? undefined } : null;
    highlightTracks();
    onSelectTrack?.(iso);
    updateSelectedPosition();
}

// Highlight an event's feature (an entity: see `features`; null for none), and tell
// onHoverFeature what it is
let onHoverFeature = null;
let hoveredFeature = null;
function setHoveredFeature(entity) {
    if (entity === hoveredFeature) { return; }
    const previous = hoveredFeature;
    hoveredFeature = entity;
    if (previous) { applyHighlight(previous); }
    if (entity) { applyHighlight(entity); }
    updateCursor();
    updateGlobeHandles();
    reportHovered();
}

// The hovered feature's description, for its tooltip, unless it's the selected one (whose
// own tooltip already says)
function reportHovered() {
    const shown = hoveredFeature && hoveredFeature !== selected?.entity;
    onHoverFeature?.(shown ? features.get(hoveredFeature).label() : null);
}

// A feature is highlighted while it's hovered or selected (so up to two are at once with a
// mouse; without hovering, only the selected one is)
function applyHighlight(entity) {
    features.get(entity)?.highlight(entity === hoveredFeature || entity === selected?.entity
        || (shadowLit && umbralShadowEntities.includes(entity)));
}

// Select an event's feature (an entity: see `features`; null for none), clicked at a point
// on the screen: it stays highlighted, and its tooltip stays where it was clicked (on the
// feature, so moving with it, and with the camera), until it's unselected. Only one is
// selected at a time. onSelectFeature hears its description, and onSelectedFeatureMove
// where its tooltip belongs (see updateSelectedPosition()).
let onSelectFeature = null;
let onSelectedFeatureMove = null;
let selected = null; // { entity, anchor: (time => Cartesian3 | undefined) }
let lastSelectedPosition = null;

function setSelectedFeature(entity, position) {
    const previous = selected?.entity ?? null;
    if (entity === previous) { return; }
    selected = entity ? { entity, anchor: anchorAt(entity, position) } : null;
    if (previous) { applyHighlight(previous); }
    if (entity) { applyHighlight(entity); }
    onSelectFeature?.(entity ? features.get(entity).label() : null);
    reportHovered();
    updateSelectedPosition();
}

// Where on the Earth a point on the screen is: on the terrain, or failing that the ellipsoid
function surfaceAt(position) {
    const scene = viewer.scene;
    const ray = scene.camera.getPickRay(position);
    return (ray && scene.globe.pick(ray, scene)) ?? scene.camera.pickEllipsoid(position, scene.globe.ellipsoid);
}

// The point (a function of the time) a feature's tooltip is anchored to, clicked at a point
// on the screen: that point, on a feature that doesn't move; on one that does, the same
// place relative to it (to its reference point, in its local east/north/up frame)
function anchorAt(entity, position) {
    const point = position && surfaceAt(position);
    if (!point) { return () => undefined; }
    const reference = features.get(entity).reference;
    const start = reference?.(viewer.clock.currentTime);
    if (!start) { return () => point; }
    const local = Cesium.Matrix4.multiplyByPoint(
        Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(start), new Cesium.Matrix4()),
        point, new Cesium.Cartesian3()
    );
    const frame = new Cesium.Matrix4();
    return time => {
        const now = reference(time);
        if (!now) { return undefined; }
        Cesium.Transforms.eastNorthUpToFixedFrame(now, undefined, frame);
        return Cesium.Matrix4.multiplyByPoint(frame, local, new Cesium.Cartesian3());
    };
}

// After each frame (and on selecting): where the selected feature's (or, in 'tracks' mode,
// track's) tooltip belongs on the page ({ x, y }, client pixels), or null while there's
// none or its anchor is hidden (behind the Earth, or with the feature off it), told to
// onSelectedFeatureMove when it changes
function updateSelectedPosition() {
    if (!viewer) { return; }
    let position = null;
    const point = mode === 'event' ? selected?.anchor(viewer.clock.currentTime) : selectedTrack?.point;
    if (point) {
        const scene = viewer.scene;
        const visible = point
            && new Cesium.EllipsoidalOccluder(scene.globe.ellipsoid, scene.camera.positionWC).isPointVisible(point);
        const onCanvas = visible && Cesium.SceneTransforms.worldToWindowCoordinates(scene, point);
        if (onCanvas) {
            const rect = viewer.canvas.getBoundingClientRect();
            position = { x: rect.left + onCanvas.x, y: rect.top + onCanvas.y };
        }
    }
    const last = lastSelectedPosition;
    const same = position && last ? Math.abs(position.x - last.x) < 0.5 && Math.abs(position.y - last.y) < 0.5
        : position === last;
    if (same) { return; }
    lastSelectedPosition = position;
    onSelectedFeatureMove?.(position);
}

// A theme color (a CSS custom property, in any CSS color syntax) as a Cesium color: a canvas
// does the converting
function themeColor(property) {
    const css = getComputedStyle(document.documentElement).getPropertyValue(property).trim();
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return Cesium.Color.fromBytes(r, g, b, 255);
}
