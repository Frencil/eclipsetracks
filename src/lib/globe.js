// The Cesium side of the app: owns the viewer and everything loaded into it. Svelte drives
// it through the exported functions; no Cesium object should ever be put in Svelte state.

import { expandSampledPolygon } from './sampled_polygon.js';
import { viewerToHash, hashToViewer } from './url_state.js';

const Cesium = window.Cesium;

Cesium.Ion.defaultAccessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiIwZTg5YWQ4MC1lYjRiLTQ5MTItODZmYS01MTUzMzI0ODc5NDMiLCJpZCI6MTkzNTA3LCJpYXQiOjE3MDY4NDk3MzR9.TRMsdXhzoDwuo6OGLTF0JdJA0aOePU52H-mKy0ZgihI";

let viewer = null;
let currentEvent = null;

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
        'EclipseTracks.org | ' + currentEvent.iso + ' ' + currentEvent.type + ' Solar Eclipse',
        '?show=' + currentEvent.iso + '#' + viewerToHash(viewer)
    );
}

// Replace whatever is loaded with the given event (see eclipses.svelte.js for its shape)
export function showEvent(event) {
    if (!viewer || event === currentEvent) { return; }
    currentEvent = event;
    viewer.dataSources.removeAll(true);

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
    });
    viewer.dataSources.add(trackDataSource);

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
        viewer.dataSources.add(shadowDataSource);
    }

    // The viewer's clock follows the most recently added data source, but only the umbral
    // track document defines a clock (covering the whole shadow), so track that one
    viewer.clockTrackedDataSource = trackDataSource;
}
