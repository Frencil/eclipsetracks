// Data for track maps (see components/track_map/): the world's land and each event's track
// outline, each loaded once and cached.

import { outlineFromDegrees, polarXY, ringToPath, unwrapRing, xyToPath } from './geometry.js';

// Land: Natural Earth 1:110m land (all land merged, no borders), from the world-atlas
// package, as SVG paths: { equirectangular, north, south } (the last two are polar maps).
// Loaded lazily, in its own chunk, and only once.
let landPathsPromise = null;

export function loadLandPaths() {
    if (!landPathsPromise) {
        landPathsPromise = Promise.all([
            import('world-atlas/land-110m.json'),
            import('topojson-client'),
        ]).then(([{ default: topology }, { feature }]) => {
            const land = feature(topology, topology.objects.land);
            const polygons = land.type === 'FeatureCollection'
                ? land.features.flatMap(f => polygonsOf(f.geometry))
                : polygonsOf(land.geometry);
            const rings = polygons.flat().map(points => ({ points, ...unwrapRing(points) }));
            // A polar map can't show the land around its opposite pole (Antarctica, on the
            // north polar map): it would wrap around the whole map. Polar maps never show that
            // far from their pole, so it's left out.
            const polarPath = pole => rings
                .filter(r => r.pole !== -pole)
                .map(r => xyToPath(r.points.map(p => polarXY(p, pole))))
                .join('');
            return {
                equirectangular: rings.map(r => ringToPath(r.ring)).join(''),
                north: polarPath(1),
                south: polarPath(-1),
            };
        });
    }
    return landPathsPromise;
}

function polygonsOf(geometry) {
    return geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
}

// Track outlines by event: from the umbral track's outline polygon (`track_length_fill_<iso>`
// in its CZML, the same file the globe loads), as outlineFromDegrees() builds them
const outlines = new Map();

export function loadTrackOutline(event) {
    if (!outlines.has(event.iso)) {
        const outline = fetch(event.umbral_track_path)
            .then(response => {
                if (!response.ok) { throw new Error(response.url + ': ' + response.status); }
                return response.json();
            })
            .then(czml => {
                const packet = czml.find(p => p.id?.startsWith('track_length_fill') && p.polygon);
                if (!packet) { throw new Error('No track outline in ' + event.umbral_track_path); }
                return outlineFromDegrees(packet.polygon.positions.cartographicDegrees);
            });
        outline.catch(() => outlines.delete(event.iso)); // let a failed load be retried
        outlines.set(event.iso, outline);
    }
    return outlines.get(event.iso);
}
