// The polygon between two lines (an area along a track: a band of the penumbral track, or the
// umbral track's fill), in pieces along its length.
//
// Cesium triangulates a polygon flattened onto the plane touching the Earth at its middle,
// which squashes whatever's far from there: a track can wrap a third of the way around the
// Earth, and its outline, flattened, can fold over itself, so the triangles come out wrong
// toward its ends (filling past its edges, or short of them). Pieces at most MAX_PIECE_KM
// long are near enough flat. Each piece keeps every vertex of both lines along it, and is
// cut across them at points on the lines (on the great circle arcs between their vertices,
// which is how they're drawn), so the pieces edge the lines exactly, and meet each other.

const Cesium = window.Cesium;

const MAX_PIECE_KM = 1500;

// Rings (arrays of Cartesian3) of the polygon a, then end, then b back, then start (a and b
// Cartesian3 lines running the same way; start and end any points joining them at their
// ends), in pieces: each the stretch of a and of b between the same fractions of their
// lengths, with start in the first and end in the last
export function stripPieces(a, b, { start = [], end = [], ellipsoid = Cesium.Ellipsoid.WGS84 } = {}) {
    const lengthA = cumulative(a);
    const lengthB = cumulative(b);
    const longest = Math.max(lengthA.at(-1), lengthB.at(-1));
    const count = Math.max(1, Math.ceil(longest / (MAX_PIECE_KM * 1000)));
    const piecesA = cut(a, lengthA, count, ellipsoid);
    const piecesB = cut(b, lengthB, count, ellipsoid);
    return piecesA.map((pieceA, i) => [
        ...pieceA,
        ...(i === count - 1 ? end : []),
        ...[...piecesB[i]].reverse(),
        ...(i === 0 ? start : []),
    ]);
}

// The distance along a line to each of its vertices (metres, straight between them: near
// enough for where to cut)
function cumulative(line) {
    const lengths = [0];
    for (let i = 1; i < line.length; i++) {
        lengths.push(lengths[i - 1] + Cesium.Cartesian3.distance(line[i - 1], line[i]));
    }
    return lengths;
}

// A line cut into count stretches of equal length, each with its vertices and the points
// it's cut at
function cut(line, lengths, count, ellipsoid) {
    const total = lengths.at(-1);
    const pieces = [];
    let piece = [line[0]];
    let i = 1;
    for (let k = 1; k < count; k++) {
        const at = (total * k) / count;
        while (i < line.length - 1 && lengths[i] <= at) { piece.push(line[i++]); }
        const span = lengths[i] - lengths[i - 1];
        const point = between(line[i - 1], line[i], span > 0 ? (at - lengths[i - 1]) / span : 0, ellipsoid);
        piece.push(point);
        pieces.push(piece);
        piece = [point];
    }
    while (i < line.length) { piece.push(line[i++]); }
    pieces.push(piece);
    return pieces;
}

// The point a fraction of the way along the geodesic from p to q
function between(p, q, fraction, ellipsoid) {
    const geodesic = new Cesium.EllipsoidGeodesic(
        ellipsoid.cartesianToCartographic(p), ellipsoid.cartesianToCartographic(q), ellipsoid);
    return ellipsoid.cartographicToCartesian(geodesic.interpolateUsingFraction(fraction));
}

// A ring (Cartesian3s) with points added along its long edges (along their geodesics), so
// none is over maxKm: for cutting it out of pieces of a strip (see shadow_band.js), which
// treats edges as straight in a projection centred on each piece, near enough so only for
// short ones
export function densify(ring, maxKm = 200, ellipsoid = Cesium.Ellipsoid.WGS84) {
    const dense = [];
    for (let i = 0; i < ring.length; i++) {
        const p = ring[i];
        const q = ring[(i + 1) % ring.length];
        dense.push(p);
        const steps = Math.ceil(Cesium.Cartesian3.distance(p, q) / (maxKm * 1000));
        for (let k = 1; k < steps; k++) { dense.push(between(p, q, k / steps, ellipsoid)); }
    }
    return dense;
}
