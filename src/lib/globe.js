// The Cesium side of the app: owns the viewer and everything loaded into it. Svelte drives
// it through the exported functions; no Cesium object should ever be put in Svelte state.

import { GlobeFade } from './globe_fade.js';
import { ManyTracks } from './many_tracks.js';
import { expandSampledPolygon } from './sampled_polygon.js';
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

// Terrain: the world's, for an event, but the plain ellipsoid (flat terrain) in 'tracks' mode,
// so tracks can be drawn on its surface, which is far faster than clamping many of them to
// terrain, with nothing to hide them. World terrain loads once, asynchronously.
const flatTerrain = new Cesium.EllipsoidTerrainProvider();
let worldTerrain = null;

function applyTerrain() {
    const terrain = mode === 'tracks' || !worldTerrain ? flatTerrain : worldTerrain;
    if (viewer.terrainProvider !== terrain) { viewer.terrainProvider = terrain; }
}

// In 'tracks' mode: the tracks shown (see many_tracks.js), kept (hidden) while an event is
// shown, so coming back to them costs nothing. The track under the mouse is highlighted and
// reported to onHoverTrack (its event's iso, or null when the mouse leaves it), and clicking
// a track calls onSelectTrack with its event's iso. onBusyTracks hears whether tracks are
// still being loaded or built (see updateBusy()).
let manyTracks = null;
let onSelectTrack = null;
let onHoverTrack = null;
let onBusyTracks = null;
let hoveredIso = null;
let busy = false;
let trackInput = null; // our mouse handler
let defaultClick = null; // the viewer's own click action (selecting entities), while replaced

// The event's layers: their data sources (when loaded into the viewer), and whether each is
// shown. Visibility carries over from event to event.
const layers = {
    umbralTrack: { dataSource: null, visible: true },
    umbralShadow: { dataSource: null, visible: true },
};

// Show or hide a layer (see `layers`), for this event and the ones after it
export function setLayerVisible(name, visible) {
    const layer = layers[name];
    layer.visible = visible;
    if (layer.dataSource) { layer.dataSource.show = visible && mode === 'event'; }
}

function addLayer(name, dataSource) {
    dataSource.show = layers[name].visible && mode === 'event';
    layers[name].dataSource = dataSource;
    viewer.dataSources.add(dataSource);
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

// Create the viewer in the given element. Returns a function that destroys it.
export function createGlobe(container) {
    // Get the default list of available imagery providers and select Bing Maps with labels.
    const availableBaseLayers = Cesium.createDefaultImageryProviderViewModels();
    const defaultImageryProviderViewModel = availableBaseLayers.find(
        vm => vm.name === 'Bing Maps Aerial with Labels'
    ) || availableBaseLayers[0];

    viewer = new Cesium.Viewer(container, {
        imageryProviderViewModels: availableBaseLayers,
        selectedImageryProviderViewModel: defaultImageryProviderViewModel,
    });
    const created = viewer;
    Cesium.createWorldTerrainAsync().then(terrain => {
        worldTerrain = terrain;
        if (viewer === created) { applyTerrain(); }
    }).catch(err => console.error('Unable to load world terrain: ' + err));

    // A new viewer has nothing loaded, whatever an earlier one had (development's hot
    // updates can replace the viewer)
    mode = 'event';
    currentEvent = null;
    looked = false;
    fade = null;
    resumeAnimating = false;
    pendingSetUp = null;
    globeFade = new GlobeFade(viewer);
    manyTracks = new ManyTracks(viewer.scene, themeColor('--color-warning-500'));
    trackLineColors = {
        central: themeColor('--color-warning-500'),
        limit: themeColor('--color-error-500'),
    };
    manyTracks.visible = false;

    // Turn on day/night lighting
    viewer.scene.globe.enableLighting = true;

    // Smooth edges with FXAA. The multisampling Cesium does by default doesn't smooth the
    // edges of lines clamped to the ground (track lines): their shader cuts them off sharply.
    viewer.scene.postProcessStages.fxaa.enabled = true;

    // Update the hash on any complete move of the camera
    viewer.camera.moveEnd.addEventListener(onMoveEnd);

    busy = false;
    viewer.scene.postRender.addEventListener(updateBusy);

    trackInput = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    trackInput.setInputAction(onTrackMouseMove, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    viewer.canvas.addEventListener('mouseleave', onTrackMouseLeave);

    return () => {
        trackInput.destroy();
        trackInput = null;
        hoveredIso = null;
        cancelFade();
        globeFade.destroy();
        globeFade = null;
        manyTracks.destroy();
        manyTracks = null;
        viewer.destroy();
        viewer = null;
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

// The URL hash for the event shown (its camera and clock), or '' if none is
export function viewHash() {
    return viewer && currentEvent ? '#' + viewerToHash(viewer) : '';
}

// Unload the event shown, for showEvent() to load another. Neither mode unloads the other's
// things: they're only hidden (by applyModeLook()), so switching back costs nothing.
function clearEvent() {
    viewer.camera.cancelFlight();
    pendingSetUp = null;
    viewer.dataSources.removeAll(true);
    currentEvent = null;
    for (const layer of Object.values(layers)) { layer.dataSource = null; }
}

let resumeAnimating = false;

function setMode(next) {
    if (next === mode) { return; }
    mode = next;
    const timeless = mode === 'tracks';
    fadeTo(applyModeLook);
    for (const widget of [viewer.animation, viewer.timeline]) {
        widget.container.style.visibility = timeless ? 'hidden' : 'visible';
    }
    // The event's clock pauses while it's hidden, and carries on when it's shown again
    if (timeless) {
        resumeAnimating = viewer.clock.shouldAnimate;
        viewer.clock.shouldAnimate = false;
    } else {
        viewer.clock.shouldAnimate = resumeAnimating;
    }

    // Clicking a track selects its event, in place of the viewer's own entity selection
    // (and its info box)
    const input = viewer.screenSpaceEventHandler;
    const CLICK = Cesium.ScreenSpaceEventType.LEFT_CLICK;
    if (timeless) {
        defaultClick = input.getInputAction(CLICK);
        input.setInputAction(onTrackClick, CLICK);
    } else if (defaultClick) {
        input.setInputAction(defaultClick, CLICK);
        defaultClick = null;
    }
    viewer.forceResize(); // so Cesium's credits move into the space they leave
}

// What changes the globe's look between modes: its lighting, terrain and the tracks shown.
// Swapping terrain drops the globe's tiles until they reload, so fadeTo() hides the change.
function applyModeLook() {
    const timeless = mode === 'tracks';
    viewer.scene.globe.enableLighting = !timeless;
    manyTracks.visible = timeless;
    for (const layer of Object.values(layers)) {
        if (layer.dataSource) { layer.dataSource.show = layer.visible && !timeless; }
    }
    applyTerrain();
}

// Fade the globe (and its atmosphere's glow, and what's drawn on it, but not the stars around
// it: see globe_fade.js) out, then apply a change to it, then fade it back in once its tiles have loaded (or after FADE_WAIT_MS, whichever is
// first; flying to an event keeps tiles loading). The first change, before anything has been
// shown, and changes for anyone preferring reduced motion, apply at once.
const FADE_OUT_MS = 100;
const FADE_IN_MS = 100;
const FADE_WAIT_MS = 1500;
let looked = false; // whether a mode's look has been shown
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
// finishes loading while the tracks are shown, until it's shown again. Returns whether the
// event was the one already loaded and set up (shown again as it was, so its view is the
// URL's).
export function showEvent(event, { flyTo = true } = {}) {
    if (!viewer) { return false; }
    looked = true;
    setHovered(null);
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
    // The hash the page was opened with is the first event's alone; if it's left before it
    // has loaded, the hash goes unused
    const hash = hasTriedToLoadUrlHash ? null : openingHash;
    hasTriedToLoadUrlHash = true;

    // Load the umbral track CZML into the viewer and set viewer camera/clock from hash if
    // necessary. The umbral shadow (if any) is a separate, much larger compact document
    // (see sampled_polygon.js) loaded independently, so the track can appear first on
    // slow connections.
    const trackDataSource = new Cesium.CzmlDataSource();
    loadTrackCzml(event).then(czml => trackDataSource.load(czml).then(() => czml)).then(czml => {
        // Ignore loads that finish after the user has moved on to another event
        if (currentEvent !== event) { return; }
        for (const entity of trackDataSource.entities.values) {
            if (!entity.polyline) { continue; }
            entity.polyline.width = TRACK_LINE_WIDTH;
            const central = entity.id.startsWith('track_central_line_');
            entity.polyline.material = new Cesium.ColorMaterialProperty(
                central ? trackLineColors.central : trackLineColors.limit
            );
        }
        const setUp = () => {
            if (currentEvent !== event || mode !== 'event') { return; }
            // The event's clock, now: Cesium would copy it from the CZML on a later tick,
            // after the view's been recorded
            trackDataSource.clock?.getValue(viewer.clock);
            if (hash) {
                urlLoadHashSucceeded = hashToViewer(viewer, hash);
                // The hash sets the camera and clock
                if (urlLoadHashSucceeded) {
                    recordView(window.history.replaceState);
                    return;
                }
            }
            viewer.clock.shouldAnimate = true;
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
    addLayer('umbralTrack', trackDataSource);

    if (event.has_umbral_shadow) {
        const shadowDataSource = new Cesium.CzmlDataSource();
        fetch(event.umbral_shadow_path).then(response => {
            if (!response.ok) { throw new Error(response.url + ': ' + response.status); }
            return response.json();
        }).then(compact => {
            if (currentEvent !== event) { return; }
            return shadowDataSource.load(expandSampledPolygon(compact));
        }).catch(err => {
            console.warn('Unable to load umbral shadow for ' + event.iso + ': ' + err);
        });
        addLayer('umbralShadow', shadowDataSource);
    }

    // The viewer's clock follows the most recently added data source, but only the umbral
    // track document defines a clock (covering the whole shadow), so track that one
    viewer.clockTrackedDataSource = trackDataSource;
}

// The width of an event's track lines (its limits and central line), in pixels, and their
// theme colours (set by createGlobe()), in place of the CZML's
const TRACK_LINE_WIDTH = 3;
let trackLineColors = null;

// Where to fly to for an event: 10,000 km above the middle of its central line (from its
// umbral track CZML)
function cameraPosition(czml) {
    const packet = czml.find(p => p.id?.startsWith('track_central_line_'));
    const degrees = packet.polyline.positions.cartographicDegrees;
    const points = degrees.length / 3;
    const middle = Math.min(Math.round(points / 2), points - 1) * 3;
    return Cesium.Cartesian3.fromDegrees(degrees[middle], degrees[middle + 1], 10000000.0);
}

// Show the tracks of all the given events at once, in place of anything else shown (in
// 'tracks' mode). Called again with a new list, only what's shown changes: tracks are built
// a century at a time, the first time any of them is wanted, and kept (see many_tracks.js).
export function showTracks(events, { onSelect = null, onHover = null, onBusy = null } = {}) {
    if (!viewer) { return; }
    onSelectTrack = onSelect;
    onHoverTrack = onHover;
    onBusyTracks = onBusy;
    if (mode !== 'tracks') {
        // Leave the camera where it is, even mid-flight to the event
        viewer.camera.cancelFlight();
        setMode('tracks');
    }
    looked = true;
    if (hoveredIso && !events.some(event => event.iso === hoveredIso)) { setHovered(null); }
    manyTracks.show(events);
}

// Whether tracks are still being loaded or built. Checked after each frame; onBusyTracks
// hears of changes.
function updateBusy() {
    const now = mode === 'tracks' && manyTracks.busy;
    if (now === busy) { return; }
    busy = now;
    onBusyTracks?.(busy);
}

// The iso of the track at a point on the screen, if any
function trackAt(position) {
    if (mode !== 'tracks' || !position) { return null; }
    return manyTracks.pick(position);
}

// Picking renders the scene, so mouse moves are picked at most once per frame
let pendingMove = null;
function onTrackMouseMove({ endPosition }) {
    if (mode !== 'tracks') { return; }
    const scheduled = pendingMove !== null;
    pendingMove = Cesium.Cartesian2.clone(endPosition);
    if (scheduled) { return; }
    requestAnimationFrame(() => {
        const position = pendingMove;
        pendingMove = null;
        if (viewer) { setHovered(trackAt(position)); }
    });
}

// Leaving the globe (e.g. for the side panel) leaves any track
function onTrackMouseLeave() {
    pendingMove = null;
    if (viewer && mode === 'tracks') { setHovered(null); }
}

function onTrackClick({ position }) {
    const iso = trackAt(position);
    if (iso && onSelectTrack) { onSelectTrack(iso); }
}

// Highlight a track by iso (null for none)
function setHovered(iso) {
    if (iso === hoveredIso) { return; }
    hoveredIso = iso;
    manyTracks.highlight(iso);
    viewer.canvas.style.cursor = iso ? 'pointer' : '';
    onHoverTrack?.(iso);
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
