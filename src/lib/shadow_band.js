// The band between two nested shadow contours (see globe.js's penumbral shadow): the outer
// contour with the inner one cut out. Mostly the inner contour is wholly inside the outer,
// and the band is the outer with the inner as a hole. But near sunrise and sunset, where the
// Earth's edge cuts both off, they share that edge (as nearly as their vertices allow), and
// the inner pokes through the outer along it: a hole there breaks the triangulation, so the
// band is instead the outer minus the inner, worked out on the fly (a "C" rather than a
// donut).
//
// Both are worked out in an azimuthal equidistant projection centred on the outer contour,
// which is one-to-one for anything less than half a world away (a shadow is on the sunlit
// half), and is cheap to project into and out of exactly.

const Cesium = window.Cesium;

const scratch = new Cesium.Cartesian3();

// The projection centred on the middle of some positions (Cartesian3s on the ellipsoid)
function projection(positions) {
    const centre = new Cesium.Cartesian3();
    for (const p of positions) {
        Cesium.Cartesian3.add(centre, Cesium.Cartesian3.normalize(p, scratch), centre);
    }
    Cesium.Cartesian3.normalize(centre, centre);
    const axis = Math.abs(centre.z) < 0.9 ? Cesium.Cartesian3.UNIT_Z : Cesium.Cartesian3.UNIT_X;
    const east = Cesium.Cartesian3.normalize(Cesium.Cartesian3.cross(axis, centre, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    const north = Cesium.Cartesian3.cross(centre, east, new Cesium.Cartesian3());
    return {
        // A position as a point { x, y, position } (radians from the centre)
        project(position) {
            const u = Cesium.Cartesian3.normalize(position, scratch);
            const cos = Math.min(1, Math.max(-1, Cesium.Cartesian3.dot(u, centre)));
            const x = Cesium.Cartesian3.dot(u, east);
            const y = Cesium.Cartesian3.dot(u, north);
            const sin = Math.hypot(x, y);
            const angle = Math.atan2(sin, cos);
            const scale = sin > 1e-15 ? angle / sin : 1;
            return { x: x * scale, y: y * scale, position };
        },
        // The position (on the ellipsoid) of a projected point
        unproject(x, y, ellipsoid) {
            const angle = Math.hypot(x, y);
            const u = Cesium.Cartesian3.multiplyByScalar(centre, Math.cos(angle), new Cesium.Cartesian3());
            if (angle > 1e-15) {
                const s = Math.sin(angle) / angle;
                Cesium.Cartesian3.add(u, Cesium.Cartesian3.multiplyByScalar(east, x * s, scratch), u);
                Cesium.Cartesian3.add(u, Cesium.Cartesian3.multiplyByScalar(north, y * s, scratch), u);
            }
            return ellipsoid.scaleToGeocentricSurface(u, u);
        },
    };
}

// The polygon hierarchy of the band between an outer and an inner contour (arrays of
// Cartesian3), or undefined if there's none
export function bandHierarchy(outer, inner, ellipsoid) {
    return difference_(outer, inner, ellipsoid, false)[0];
}

// The polygon hierarchies of an outer ring with an inner one cut out (arrays of Cartesian3):
// like bandHierarchy(), but keeping every piece but slivers (less than SLIVER of the
// largest), for an inner ring that may poke out of the outer at both ends, cutting it in two
// (as the umbral track can the penumbral track's innermost band: see penumbral_track.js)
const SLIVER = 0.01;
export function cutHierarchies(outer, inner, ellipsoid) {
    return difference_(outer, inner, ellipsoid, true);
}

function difference_(outer, inner, ellipsoid, keepAll) {
    const { project, unproject } = projection(outer);
    const a = outer.map(project);
    const b = inner.map(project);
    const pieces = difference(a, b);
    if (pieces === null) {
        // The boundaries don't cross: the inner is a hole in the outer, or outside it
        if (contains(a, b[0])) {
            return [new Cesium.PolygonHierarchy(outer, [new Cesium.PolygonHierarchy(inner)])];
        }
        return contains(b, a[0]) ? [] : [new Cesium.PolygonHierarchy(outer)];
    }
    // Where two contours share the Earth's edge, they cross back and forth along it, leaving
    // slivers beside the band: keep only the band, the largest piece (or, keeping all, the
    // pieces that aren't slivers)
    const areas = pieces.map(piece => (piece.length >= 3 ? Math.abs(signedArea(piece)) : 0));
    const largestArea = Math.max(0, ...areas);
    if (!largestArea) { return []; }
    const kept = keepAll ? pieces.filter((_, i) => areas[i] >= largestArea * SLIVER)
        : [pieces[areas.indexOf(largestArea)]];
    return kept.map(piece => new Cesium.PolygonHierarchy(piece.map(p => p.position ?? unproject(p.x, p.y, ellipsoid))));
}

function signedArea(ring) {
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        sum += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
    }
    return sum / 2;
}

// Whether a point is inside a ring (even-odd rule)
function contains(ring, point) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const p = ring[i];
        const q = ring[j];
        if ((p.y > point.y) !== (q.y > point.y)
            && point.x < ((q.x - p.x) * (point.y - p.y)) / (q.y - p.y) + p.x) {
            inside = !inside;
        }
    }
    return inside;
}

// Where segments p1-p2 and q1-q2 cross, as the fractions along each, or null if they don't
// (touching at an end doesn't count: contours from separate cones never share a vertex)
function crossing(p1, p2, q1, q2) {
    const rx = p2.x - p1.x, ry = p2.y - p1.y;
    const sx = q2.x - q1.x, sy = q2.y - q1.y;
    const denominator = rx * sy - ry * sx;
    if (denominator === 0) { return null; }
    const dx = q1.x - p1.x, dy = q1.y - p1.y;
    const t = (dx * sy - dy * sx) / denominator;
    const u = (dx * ry - dy * rx) / denominator;
    return t > 0 && t < 1 && u > 0 && u < 1 ? { t, u } : null;
}

// A ring as a circular doubly linked list of nodes, with crossings (each a list of
// [edge index, fraction, node]) inserted along its edges
function linked(ring, crossings) {
    const nodes = [];
    ring.forEach((point, i) => {
        nodes.push({ ...point, crossing: false });
        crossings.filter(c => c[0] === i).sort((c, d) => c[1] - d[1]).forEach(c => nodes.push(c[2]));
    });
    nodes.forEach((node, i) => {
        node.next = nodes[(i + 1) % nodes.length];
        node.prev = nodes[(i + nodes.length - 1) % nodes.length];
    });
    return nodes;
}

// a minus b (rings of points), by Greiner and Hormann's algorithm: a list of rings, or null
// if their boundaries don't cross
function difference(a, b) {
    const aCrossings = [];
    const bCrossings = [];
    for (let i = 0; i < a.length; i++) {
        const p1 = a[i], p2 = a[(i + 1) % a.length];
        for (let j = 0; j < b.length; j++) {
            const q1 = b[j], q2 = b[(j + 1) % b.length];
            const hit = crossing(p1, p2, q1, q2);
            if (!hit) { continue; }
            const x = p1.x + hit.t * (p2.x - p1.x);
            const y = p1.y + hit.t * (p2.y - p1.y);
            const onA = { x, y, crossing: true, done: false };
            const onB = { x, y, crossing: true, done: false };
            onA.other = onB;
            onB.other = onA;
            aCrossings.push([i, hit.t, onA]);
            bCrossings.push([j, hit.u, onB]);
        }
    }
    if (!aCrossings.length) { return null; }
    const aNodes = linked(a, aCrossings);
    const bNodes = linked(b, bCrossings);

    // Which way to go from each crossing: along a where it's outside b, and along b where
    // it's inside a (backward, as it turns out, so the band's outline runs one way round)
    let forward = contains(b, a[0]);
    for (const node of aNodes) {
        if (node.crossing) { node.forward = forward; forward = !forward; }
    }
    forward = !contains(a, b[0]);
    for (const node of bNodes) {
        if (node.crossing) { node.forward = forward; forward = !forward; }
    }

    const rings = [];
    for (const start of aNodes) {
        if (!start.crossing || start.done) { continue; }
        const ring = [];
        let node = start;
        let guard = 4 * (aNodes.length + bNodes.length);
        do {
            node.done = node.other.done = true;
            ring.push(node);
            const forward = node.forward;
            do {
                node = forward ? node.next : node.prev;
                if (!node.crossing) { ring.push(node); }
            } while (!node.crossing && --guard > 0);
            node = node.other;
        } while (!node.done && --guard > 0);
        if (guard <= 0) { return []; } // malformed: show nothing rather than hang
        rings.push(ring);
    }
    return rings;
}
