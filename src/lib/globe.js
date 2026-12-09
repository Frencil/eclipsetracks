// The Cesium side of the app: owns the viewer and everything loaded into it. Svelte drives
// it through the exported functions; no Cesium object should ever be put in Svelte state.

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

// In 'tracks' mode: one data source holding every track shown, and the tracks in it, by iso
// (each the ids of its entities, empty while it loads). Each track is only its outline
// polygon's semi-transparent fill, drawn on the (flat) surface rather than clamped to it,
// plus an outline shown while it's highlighted. The track under the mouse is highlighted
// (more opaque, and outlined) and reported to onHoverTrack (its event's iso, or null when the
// mouse leaves it), and clicking a track calls onSelectTrack with its event's iso.
// onBusyTracks hears whether tracks are still being loaded or drawn (see updateBusy()).
const TRACK_FILL = 'track_length_fill_';
const TRACK_OUTLINE = 'track_outline_';
let tracksDataSource = null;
const shownTracks = new Map();
let onSelectTrack = null;
let onHoverTrack = null;
let onBusyTracks = null;
let hoveredIso = null;
const pendingLoads = new Set(); // showTracks() loads still fetching or processing
let busy = false;
let entitiesReady = true; // whether all entities' geometry was built, as of the last frame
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
    if (layer.dataSource) { layer.dataSource.show = visible; }
}

function addLayer(name, dataSource) {
    dataSource.show = layers[name].visible;
    layers[name].dataSource = dataSource;
    viewer.dataSources.add(dataSource);
}

// Whether we've tried to load the view state from the hash. Only ever do this exactly
// once on page load _and_ don't also do a "fly-to" when doing it.
let hasTriedToLoadUrlHash = false;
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
    tracksDataSource = null;
    shownTracks.clear();

    // Turn on day/night lighting
    viewer.scene.globe.enableLighting = true;

    // Update the hash on any complete move of the camera
    viewer.camera.moveEnd.addEventListener(onMoveEnd);

    // The data source display's own `ready` stays true once it's first ready; what each
    // frame's update returns says whether everything is built now
    busy = false;
    entitiesReady = true;
    const display = viewer.dataSourceDisplay;
    const updateDisplay = display.update.bind(display);
    display.update = time => (entitiesReady = updateDisplay(time));
    viewer.scene.postRender.addEventListener(updateBusy);

    trackInput = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    trackInput.setInputAction(onTrackMouseMove, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    viewer.canvas.addEventListener('mouseleave', onTrackMouseLeave);

    return () => {
        trackInput.destroy();
        trackInput = null;
        hoveredIso = null;
        viewer.destroy();
        viewer = null;
    };
}

function onMoveEnd() {
    if (!currentEvent) { return; }
    if (urlLoadHashSucceeded && !hasDeferredMoveEndFromUrlHashLoad) {
        hasDeferredMoveEndFromUrlHashLoad = true;
        return;
    }
    window.history.pushState(
        currentEvent.iso,
        'EclipseTracks.org | ' + currentEvent.date_string + ' ' + currentEvent.type + ' Solar Eclipse',
        '?show=' + currentEvent.iso + '#' + viewerToHash(viewer)
    );
}

// Unload everything shown, for showEvent() or showTracks() to load something new
function clear() {
    setHovered(null);
    viewer.camera.cancelFlight();
    viewer.dataSources.removeAll(true);
    currentEvent = null;
    for (const layer of Object.values(layers)) { layer.dataSource = null; }
    tracksDataSource = null;
    shownTracks.clear();
    pendingLoads.clear();
}

function setMode(next) {
    if (next === mode) { return; }
    mode = next;
    const timeless = mode === 'tracks';
    viewer.scene.globe.enableLighting = !timeless;
    applyTerrain();
    for (const widget of [viewer.animation, viewer.timeline]) {
        widget.container.style.visibility = timeless ? 'hidden' : 'visible';
    }
    if (timeless) {
        viewer.clockTrackedDataSource = undefined;
        viewer.clock.shouldAnimate = false;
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

// Replace whatever is loaded with the given event (see eclipses.svelte.js for its shape):
// unload everything shown, load this event's layers, and fly to it
export function showEvent(event) {
    if (!viewer || (mode === 'event' && event === currentEvent)) { return; }
    clear();
    setMode('event');
    currentEvent = event;

    // Load the umbral track CZML into the viewer and set viewer camera/clock from hash if
    // necessary. The umbral shadow (if any) is a separate, much larger compact document
    // (see sampled_polygon.js) loaded independently, so the track can appear first on
    // slow connections.
    const trackDataSource = new Cesium.CzmlDataSource();
    loadTrackCzml(event).then(czml => trackDataSource.load(czml)).then(() => {
        // Ignore loads that finish after the user has moved on to another event
        if (currentEvent !== event) { return; }
        let shouldFlyTo = true;
        if (!hasTriedToLoadUrlHash) {
            hasTriedToLoadUrlHash = true;
            urlLoadHashSucceeded = hashToViewer(viewer);
            if (urlLoadHashSucceeded) { shouldFlyTo = false; }
        }
        if (shouldFlyTo) {
            viewer.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(
                    event.camera_position[0],
                    event.camera_position[1],
                    event.camera_position[2]
                ),
            });
            // Start the clock when flying to a new event
            viewer.clock.shouldAnimate = true;
        }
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

// Show the tracks of all the given events at once, in place of anything else shown (in
// 'tracks' mode). Called again with a new list, it only adds and removes the difference.
//
// Tracks not yet shown are added together, once all their data has loaded: each change to
// the tracks shown rebuilds the geometry all of them share, so adding them one at a time,
// as each arrives, would rebuild it (and throw away any rebuild in progress) once a track.
export function showTracks(events, { onSelect = null, onHover = null, onBusy = null } = {}) {
    if (!viewer) { return; }
    onSelectTrack = onSelect;
    onHoverTrack = onHover;
    onBusyTracks = onBusy;
    if (mode !== 'tracks') {
        clear();
        setMode('tracks');
        tracksDataSource = new Cesium.CzmlDataSource('tracks');
        viewer.dataSources.add(tracksDataSource);
    }
    const source = tracksDataSource;
    const wanted = new Set(events.map(event => event.iso));

    source.entities.suspendEvents();
    for (const [iso, ids] of shownTracks) {
        if (wanted.has(iso)) { continue; }
        if (iso === hoveredIso) { setHovered(null); }
        ids?.forEach(id => source.entities.removeById(id));
        // (a load still in progress sees it's no longer wanted)
        shownTracks.delete(iso);
    }
    source.entities.resumeEvents();

    // Each load is its own entry, so a load for a track removed meanwhile (and maybe wanted
    // again, by a newer load) knows it's stale
    const loads = [];
    for (const event of events) {
        if (shownTracks.has(event.iso)) { continue; }
        const entry = [];
        shownTracks.set(event.iso, entry);
        loads.push({ event, entry, czml: loadTrackCzml(event) });
    }
    if (!loads.length) { return; }
    const current = ({ event, entry }) => source === tracksDataSource && shownTracks.get(event.iso) === entry;

    const pending = (async () => {
        const fills = [];
        for (const load of loads) {
            try {
                const packet = (await load.czml).find(packet => packet.id.startsWith(TRACK_FILL));
                if (!packet) { throw new Error('no track outline'); }
                const id = TRACK_FILL + load.event.iso;
                fills.push({ ...load, packet: { ...packet, id, polygon: { ...packet.polygon, height: 0 } } });
            } catch (err) {
                console.warn('Unable to load umbral track for ' + load.event.iso + ': ' + err);
            }
        }
        const wanted = fills.filter(current);
        if (!wanted.length) { return; }

        // A document packet of our own: each event's holds its clock, which has no place
        // here. Processing is asynchronous: the entities exist once it resolves.
        await source.process([{ id: 'document', version: '1.0' }, ...wanted.map(fill => fill.packet)]);
        source.entities.suspendEvents();
        for (const fill of wanted) {
            const entity = source.entities.getById(fill.packet.id);
            if (!current(fill)) {
                // Removed meanwhile: take it away, unless a newer load wants it again (that
                // load's processing reuses this entity)
                if (source === tracksDataSource && !shownTracks.has(fill.event.iso)) { source.entities.remove(entity); }
                continue;
            }
            const outline = addHighlight(source, entity, fill.event.iso);
            fill.entry.push(entity.id, outline.id);
        }
        source.entities.resumeEvents();
    })().catch(err => {
        console.warn('Unable to show tracks: ' + err);
    }).finally(() => {
        pendingLoads.delete(pending);
    });
    pendingLoads.add(pending);
}

// Whether tracks are still being loaded or drawn: any load still fetching or processing, or
// geometry Cesium is still building (on its workers) for tracks added. Checked after each
// frame; onBusyTracks hears of changes.
function updateBusy() {
    const now = mode === 'tracks' && (pendingLoads.size > 0 || !entitiesReady);
    if (now === busy) { return; }
    busy = now;
    onBusyTracks?.(busy);
}

// The iso of the track at a point on the screen, if any
function trackAt(position) {
    if (mode !== 'tracks' || !tracksDataSource || !position) { return null; }
    const entity = viewer.scene.pick(position)?.id;
    if (!(entity instanceof Cesium.Entity) || !tracksDataSource.entities.contains(entity)) { return null; }
    for (const prefix of [TRACK_FILL, TRACK_OUTLINE]) {
        if (entity.id.startsWith(prefix)) { return entity.id.slice(prefix.length); }
    }
    return null;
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

// Highlighting a track makes its fill more opaque and shows an outline around it (a polyline
// of its own: polygon outlines are always 1px in WebGL). Both are built when the track is
// loaded, with their color and visibility as callbacks: Cesium then updates them in place
// each frame. Setting a new material or show value on an entity would instead rebuild the
// whole batch of geometry it shares with every other track, which takes a moment.
const HOVER_FILL = Cesium.Color.BLACK.withAlpha(0.7);
let outlineColor = null;

function addHighlight(source, fill, iso) {
    const color = fill.polygon.material.color.getValue(Cesium.JulianDate.now());
    fill.polygon.material = new Cesium.ColorMaterialProperty(
        new Cesium.CallbackProperty(() => (hoveredIso === iso ? HOVER_FILL : color), false)
    );

    outlineColor ??= themeColor('--color-warning-500');
    const positions = fill.polygon.hierarchy.getValue(Cesium.JulianDate.now()).positions;
    return source.entities.add({
        id: TRACK_OUTLINE + iso,
        polyline: {
            positions: [...positions, positions[0]],
            width: 2,
            arcType: Cesium.ArcType.GEODESIC,
            material: outlineColor,
            show: new Cesium.CallbackProperty(() => hoveredIso === iso, false),
        },
    });
}

// Highlight a track by iso (null for none)
function setHovered(iso) {
    if (iso === hoveredIso) { return; }
    hoveredIso = iso;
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
