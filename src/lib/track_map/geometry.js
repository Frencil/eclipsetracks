// Geometry for track maps (see components/track_map/): pure functions, no loading or DOM.
//
// Most maps are equirectangular, in plain map coordinates: x = longitude and y = -latitude,
// in degrees. In an equirectangular projection that's all projecting is, so the world's land
// is one fixed SVG path (shared by every map) and each map is just a viewBox onto it:
// framing ("zooming" and centering on a track) costs nothing. Maps wider than the world wrap
// around by drawing everything again 360 degrees to either side.
//
// Tracks that enclose a pole would only be a band along the edge of an equirectangular map,
// and tracks entirely in high latitudes would be badly stretched east-west, so both get a
// polar map instead: an azimuthal equidistant projection centered on that pole (see
// polarXY() and polarPole()). Land has one fixed path for each pole, and these maps are rotated to fit
// the track as well as framed.

// Make a ring of [lon, lat] points drawable on a flat map. Rings that cross the
// antimeridian jump from about +180 to -180 (or back), which on a flat map would draw a
// line across the whole world; instead their longitudes are unwrapped to be continuous
// (going past ±180, where the copies drawn 360 degrees to either side fill the wrap).
// A ring that encloses a pole (Antarctica, or a track passing close enough to a pole) then
// comes back around 360 degrees from where it started: it's closed along that pole's edge
// of the map, which fills the polar band. Returns the new ring and the pole it encloses, if
// any: 1 north, -1 south, or 0.
export function unwrapRing(points) {
    const ring = [];
    for (let [lon, lat] of points) {
        if (ring.length) {
            const prev = ring[ring.length - 1][0];
            while (lon - prev > 180) { lon -= 360; }
            while (lon - prev < -180) { lon += 360; }
        }
        ring.push([lon, lat]);
    }
    let pole = 0;
    if (Math.abs(ring[ring.length - 1][0] - ring[0][0]) > 180) {
        const meanLat = ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length;
        pole = meanLat >= 0 ? 1 : -1;
        ring.push([ring[ring.length - 1][0], pole * 90], [ring[0][0], pole * 90]);
    }
    return { ring, pole };
}

// Polar maps: an azimuthal equidistant projection centered on a pole (1 north, -1 south).
// A point's distance from the center is its angular distance from the pole, in degrees (so
// distances compare with the equirectangular maps' degrees), and its direction is its
// longitude, with the prime meridian down from the North Pole or up from the South Pole
// (east is to the right either way, as on conventional polar maps).
export function polarXY([lon, lat], pole) {
    const r = 90 - pole * lat;
    const a = lon * Math.PI / 180;
    return [r * Math.sin(a), pole * r * Math.cos(a)];
}

// An SVG path for a ring of [lon, lat] points (equirectangular), to 0.1 degrees
export function ringToPath(ring) {
    return xyToPath(ring.map(([lon, lat]) => [lon, -lat]));
}

// An SVG path for a ring of [x, y] points, to 0.1 units
export function xyToPath(points) {
    return 'M' + points.map(([x, y]) => round(x) + ' ' + round(y)).join('L') + 'Z';
}

function round(v) {
    return Math.round(v * 10) / 10;
}

// Tracks that don't enclose a pole still get a polar map if they reach past the polar circle
// and stay poleward of POLAR_EDGE the whole way: tracks that only pass near a pole on their
// way to mid latitudes stay equirectangular, where most of their length isn't stretched.
const POLAR_CIRCLE = 66.5;
const POLAR_EDGE = 50;

// The pole a track's map is centered on: the one it encloses, or the one it's close to
// (see above); 1 north, -1 south, or 0 for an equirectangular map
function polarPole(enclosed, { south, north }) {
    if (enclosed) { return enclosed; }
    if (south >= POLAR_EDGE && north >= POLAR_CIRCLE) { return 1; }
    if (north <= -POLAR_EDGE && south <= -POLAR_CIRCLE) { return -1; }
    return 0;
}

// A track's outline, from the CZML cartographicDegrees of its outline polygon
// ([lon, lat, height, lon, lat, height, ...]; the north limit, then the south limit back):
// a ring of [lon, lat] points whose longitudes are unwrapped (continuous across the
// antimeridian, so possibly outside ±180), its path, bounds and the pole its map is centered
// on, if any (see polarPole()), and for those tracks their polar map points and path.
export function outlineFromDegrees(degrees) {
    const points = [];
    for (let i = 0; i < degrees.length; i += 3) {
        points.push([degrees[i], degrees[i + 1]]);
    }
    const { ring, pole: enclosed } = unwrapRing(points);

    // Shift whole turns so the track's middle longitude is within ±180
    const lons = ring.map(([lon]) => lon);
    const lats = ring.map(([, lat]) => lat);
    let west = Math.min(...lons);
    let east = Math.max(...lons);
    const shift = -360 * Math.round((west + east) / 2 / 360);
    if (shift) {
        ring.forEach(point => { point[0] += shift; });
        west += shift;
        east += shift;
    }

    const bounds = { west, east, south: Math.min(...lats), north: Math.max(...lats) };
    const pole = polarPole(enclosed, bounds);

    // On a polar map the track's own points already go around the pole (if it encloses
    // one): no closing along the edge needed
    const polarPoints = pole ? points.map(p => polarXY(p, pole)) : null;

    return {
        ring,
        pole,
        bounds,
        path: ringToPath(ring),
        polarPoints,
        polarPath: polarPoints && xyToPath(polarPoints),
    };
}

// How a width x height map of an outline is drawn: { projection, x, y, w, h } where x, y, w
// and h are its viewBox in map coordinates, and for polar maps also `pole` and `rotate`
// (degrees clockwise, applied to the map before the viewBox).
//
// Tracks around a pole get a polar map (projection 'polar') unless `projection` says
// 'equirectangular'. `zoom` is how many times narrower than the whole world (360°) the
// view is: 1 shows the whole world, 2 a hemisphere, 4 a quarter. 'auto' picks the closest of
// AUTO_ZOOMS that still shows the whole track, with some margin: never closer than a
// hemisphere, since closer views of small tracks can show little but ocean, while the
// track itself still shows at a hemisphere. Polar maps instead fit the track
// exactly (with the same margin), no closer than the quarter view. Views are centered on
// the track. Equirectangular views never show past the poles: a view is at most 180° tall,
// and is narrowed if that's too wide for its shape.
export const AUTO_ZOOMS = [2, 1];
const MARGIN = 1.3;

export function frame(outline, width, height, zoom = 'auto', projection = 'auto') {
    const aspect = height / width;
    const viewFor = z => {
        const h = Math.min((360 / z) * aspect, 180);
        return { w: h / aspect, h };
    };
    if (outline.pole && projection !== 'equirectangular') {
        return framePolar(outline, aspect, zoom === 'auto' ? null : viewFor(zoom), viewFor(4));
    }

    const { west, east, south, north } = outline.bounds;
    const trackWidth = (east - west) * MARGIN;
    const trackHeight = (north - south) * MARGIN;
    let view;
    if (zoom === 'auto') {
        const fits = AUTO_ZOOMS.map(viewFor).find(v => v.w >= trackWidth && v.h >= trackHeight);
        view = fits || viewFor(1);
    } else {
        view = viewFor(zoom);
    }

    const cx = (west + east) / 2;
    const cy = clamp(-(south + north) / 2, -90 + view.h / 2, 90 - view.h / 2);
    return { projection: 'equirectangular', x: cx - view.w / 2, y: cy - view.h / 2, ...view };
}

// Polar maps are rotated so the track fills the view best: of rotations a few degrees
// apart, the one needing the smallest view to show the whole track. Of that rotation and
// its half-turn, the one with the pole above the track on the North Pole's map, or below it
// on the South Pole's, is used, so up is roughly north as usual.
function framePolar(outline, aspect, fixed, smallest) {
    const pole = outline.pole;
    let best = null;
    for (let rotate = 0; rotate < 180; rotate += 2) {
        const b = boundsOf(rotated(outline.polarPoints, rotate));
        const h = Math.max(b.maxY - b.minY, (b.maxX - b.minX) * aspect) * MARGIN;
        if (!best || h < best.h) { best = { rotate, h, b }; }
    }
    let { rotate, b } = best;
    let cx = (b.minX + b.maxX) / 2;
    let cy = (b.minY + b.maxY) / 2;
    // Which side of the pole (at 0, 0) the track is on, judged at the middle of its length
    // (the outline is one limit, then the other back, so a quarter and three quarters of the
    // way round it): a track curving around the pole can have its ends on the far side
    const points = outline.polarPoints;
    const n = points.length;
    const [[, y1], [, y2]] = rotated([points[Math.floor(n / 4)], points[Math.floor(3 * n / 4)]], rotate);
    if (pole * (y1 + y2) < 0) { // the pole is on the wrong side: turn it all around
        rotate += 180;
        cx = -cx;
        cy = -cy;
    }

    // Never closer than `smallest`, nor wider than a hemisphere (a radius of 90)
    let h = fixed ? fixed.h : Math.max(best.h, smallest.h);
    h = Math.min(h, 180 * Math.min(1, aspect));
    const w = h / aspect;
    return { projection: 'polar', pole, rotate, x: cx - w / 2, y: cy - h / 2, w, h };
}

// Points rotated as SVG's rotate(degrees) would
function rotated(points, degrees) {
    const a = degrees * Math.PI / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    return points.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
}

function boundsOf(points) {
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function clamp(v, min, max) {
    return Math.min(Math.max(v, min), max);
}
