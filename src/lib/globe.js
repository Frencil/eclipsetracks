// The Cesium side of the app: owns the viewer and everything loaded into it. Svelte drives
// it through the exported functions; no Cesium object should ever be put in Svelte state.

import { expandSampledPolygon } from './sampled_polygon.js';
import { viewerToHash, hashToViewer } from './url_state.js';

const Cesium = window.Cesium;

Cesium.Ion.defaultAccessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiIwZTg5YWQ4MC1lYjRiLTQ5MTItODZmYS01MTUzMzI0ODc5NDMiLCJpZCI6MTkzNTA3LCJpYXQiOjE3MDY4NDk3MzR9.TRMsdXhzoDwuo6OGLTF0JdJA0aOePU52H-mKy0ZgihI";

let viewer = null;
let currentEvent = null;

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
        terrain: Cesium.Terrain.fromWorldTerrain(),
        imageryProviderViewModels: availableBaseLayers,
        selectedImageryProviderViewModel: defaultImageryProviderViewModel,
    });

    // A new viewer has nothing loaded, whatever an earlier one had (development's hot
    // updates can replace the viewer)
    currentEvent = null;

    // Turn on day/night lighting
    viewer.scene.globe.enableLighting = true;

    // Update the hash on any complete move of the camera
    viewer.camera.moveEnd.addEventListener(onMoveEnd);

    return () => {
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

// Replace whatever is loaded with the given event (see eclipses.svelte.js for its shape):
// unload everything of the previous event, load this one's, and fly to it
export function showEvent(event) {
    if (!viewer || event === currentEvent) { return; }
    currentEvent = event;
    viewer.camera.cancelFlight();
    viewer.dataSources.removeAll(true);
    for (const layer of Object.values(layers)) { layer.dataSource = null; }

    // Load the umbral track CZML into the viewer and set viewer camera/clock from hash if
    // necessary. The umbral shadow (if any) is a separate, much larger compact document
    // (see sampled_polygon.js) loaded independently, so the track can appear first on
    // slow connections.
    const trackDataSource = new Cesium.CzmlDataSource();
    trackDataSource.load(event.umbral_track_path).then(() => {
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
