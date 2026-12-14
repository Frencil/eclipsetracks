// An event's umbral track on the globe (see globe.js): its fill, its outline (the limits,
// joined at the track's ends) and its central line, from its CZML document (the scraper's
// track.py).
//
// Built like the penumbral track (see penumbral_track.js, which says why not as Cesium
// entities): primitives built once (on Cesium's workers), clamped to the ground, in the
// collection given (see globe.js for how layers are ordered); highlighting the track only
// recolours its fill, on the GPU, in place (applied once a frame, just before it's drawn,
// once the fill is ready).
//
// The outline is drawn from the fill's own outline, so it bounds the fill exactly, all the
// way round. Where the track's lines are modeled, it's the outline of everywhere the umbra
// touches, its two sides (the limits) meeting where it first and last touches the Earth
// (see the scraper's umbral_track_lines()); in documents from before that, the limits are
// joined through the central line's ends. The central line reaches the outline at the
// track's ends, so it's drawn first, then the outline over it: ground primitives are drawn
// in the order they're in their collection.
//
// The fill is made in pieces along the track (see strips.js), from its limits (and, in
// older documents, the central line's ends between them), as Cesium can't fill a shape as
// long as a track in one.
//
// The fill is lighter than the document's (FILL_ALPHA), so the umbral shadow stands out
// over it; highlighted, it takes the document's opacity.
//
// Where the document gives the central line's points with their times (its "axis": see the
// scraper's track.py), the track can say when the shadow's centred on the point of the
// central line nearest any point (see timeNear()), and mark where it is at the ends of the
// clock's window (see setWindow()).
//
// The window's marks: at each end of the window, a line across the track where the umbra
// is reaching the central line at the window's start (its leading edge), and where it's
// leaving it at its end (its trailing edge): so between them is where the umbra's whole
// passage falls in the window, and the whole event's window is the whole track. (Where the
// document doesn't say when the umbra reaches and leaves each point, they're where the
// shadow's centred.) None where the window's end is outside the line's times. Each is at
// right angles to the central line, from half the track's width
// beyond one limit to half its width beyond the other, drawn like the central line, over
// everything else (in the collection given for them: see globe.js). They change as the
// window does, so they're rebuilt at once (on this thread, as the shadows are: see
// moving_areas.js), just before a frame's drawn, only when the window (or how they're
// shown) has changed.
//
// While the mouse is over the globe, they're the window handles, to drag the window's ends
// by (see globe.js): pills, as long as the lines, filled like the track (lit like it, hovered or
// dragged), and outlined like the lines (see setHandles()).

import { stripPieces } from './strips.js';

const Cesium = window.Cesium;

const FILL_ALPHA = 0.2;

// The window's handles (see setHandles()): pills as wide as this much of their length, their
// rounded ends drawn in this many steps
const PILL_WIDTH = 0.15;
const PILL_CAP_STEPS = 12;

export class UmbralTrack {
    #scene;
    #parent;
    #collection = new Cesium.PrimitiveCollection();
    #fillPrimitive = null;
    #linePrimitives = [];
    #color;
    #highlightColor;
    #highlighted = false;
    #dirty = false; // whether the fill's colour has changed since it was last applied
    #fillIds = []; // its pieces' pick ids
    // The central line's points with their times: { points: [Cartesian3], times: [ms],
    // enters: [ms], leaves: [ms] } (when the umbra's centred on each point, reaches it and
    // leaves it)
    #axis = null;
    #limits = null; // the track's limits: [north, south], each [Cartesian3]
    #marksParent;
    #marks = new Cesium.PrimitiveCollection(); // the window's marks (see setWindow())
    #marksPrimitives = []; // the marks' (lines, or pills' fills and outlines)
    #handles = { shown: false, hovered: null, dragging: null };
    #markFrames = []; // where the marks are: { end, frame } (see #markAt())
    #marksStyle;
    #window = null; // [start, end], ms
    #marksDirty = false;
    #marksReady = false; // whether ground lines can be built at once yet

    // The fill's outline (Cartesian3s on the ellipsoid), or null
    outline = null;
    // The Moon's apparent diameter over the Sun's along the track ([least, greatest], from
    // the document's track_properties packet: see track.py), or null
    diameterRatio = null;
    // What the track is known by as a feature (see globe.js): shown whenever the layer is
    feature = { show: true };

    // scene: the Cesium scene; parent: the primitive collection to draw in. czml: the umbral
    // track's document. Options:
    // highlight (a Cesium color: the fill's highlighted colour, at its own opacity),
    // limitColor and centralColor (Cesium colors), lineWidth, and marksParent (the primitive
    // collection to draw the window's marks in).
    constructor(scene, parent, czml, { highlight, limitColor, centralColor, lineWidth, marksParent }) {
        this.#scene = scene;
        this.#parent = parent;
        parent.add(this.#collection);
        this.#marksParent = marksParent;
        marksParent.add(this.#marks);
        this.#marksStyle = { color: centralColor, width: lineWidth };
        Promise.all([Cesium.GroundPolylinePrimitive.initializeTerrainHeights(), Cesium.GroundPrimitive.initializeTerrainHeights()])
            .then(() => { this.#marksReady = true; });
        scene.preRender.addEventListener(this.#update, this);

        const fill = czml.find(packet => packet.id?.startsWith('track_length_fill_'))?.polygon;
        const line = name => czml.find(packet => packet.id?.startsWith(name))?.polyline?.positions?.cartographicDegrees;
        const central = czml.find(packet => packet.id?.startsWith('track_central_line_'))?.polyline;
        this.diameterRatio = czml.find(packet => packet.id?.startsWith('track_properties_'))
            ?.properties?.diameterRatio ?? null;
        const rgba = fill?.material?.solidColor?.color?.rgba;
        const color = rgba ? Cesium.Color.fromBytes(...rgba) : Cesium.Color.BLACK.withAlpha(0.35);
        this.#color = color.withAlpha(FILL_ALPHA);
        this.#highlightColor = highlight.withAlpha(color.alpha);

        const degrees = fill?.positions?.cartographicDegrees;
        if (degrees) {
            this.outline = Cesium.Cartesian3.fromDegreesArrayHeights(degrees);
            const north = line('track_north_line_');
            const south = line('track_south_line_');
            let pieces = [this.outline];
            if (north && south) {
                const a = Cesium.Cartesian3.fromDegreesArrayHeights(north);
                const b = Cesium.Cartesian3.fromDegreesArrayHeights(south);
                this.#limits = [a, b];
                // The outline's the limits, and, if it has two more points, the central
                // line's end and start between them (where the limits meet at their ends,
                // outlining the area the umbra sweeps, it has two fewer: those shared)
                const capped = this.outline.length === a.length + b.length + 2;
                pieces = stripPieces(a, b, capped
                    ? { end: [this.outline[a.length]], start: [this.outline.at(-1)] } : {});
            }
            this.#fillPrimitive = this.#collection.add(new Cesium.GroundPrimitive({
                geometryInstances: pieces.map((piece, i) => new Cesium.GeometryInstance({
                    id: this.#fillIds[this.#fillIds.push({ umbralTrack: 'fill', piece: i }) - 1],
                    geometry: new Cesium.PolygonGeometry({
                        polygonHierarchy: new Cesium.PolygonHierarchy(piece),
                        vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
                    }),
                    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(this.#color) },
                })),
                appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
                asynchronous: true,
            }));
        }

        const axis = czml.find(packet => packet.id?.startsWith('track_central_line_'))?.properties?.axis;
        if (axis?.samples?.length >= 6) {
            const epoch = Date.parse(axis.epoch);
            const points = [];
            const times = [];
            for (let i = 0; i + 2 < axis.samples.length; i += 3) {
                times.push(epoch + axis.samples[i] * 1000);
                points.push(Cesium.Cartesian3.fromDegrees(axis.samples[i + 1], axis.samples[i + 2]));
            }
            // When the umbra reaches and leaves each point: where one's unknown, it's taken to be
            // as long before (or after) it's centred as the other's after (or before) it; where
            // both are, when it's centred
            const contacts = axis.contacts?.length === times.length * 2 ? axis.contacts : null;
            const enters = [];
            const leaves = [];
            times.forEach((time, i) => {
                const before = contacts?.[2 * i] ?? contacts?.[2 * i + 1] ?? 0;
                const after = contacts?.[2 * i + 1] ?? contacts?.[2 * i] ?? 0;
                enters.push(time - before * 1000);
                leaves.push(time + after * 1000);
            });
            if (times.every(Number.isFinite)) { this.#axis = { points, times, enters, leaves }; }
        }

        const centralDegrees = central?.positions?.cartographicDegrees;
        if (centralDegrees) {
            this.#addLine({ umbralTrack: 'central' }, Cesium.Cartesian3.fromDegreesArrayHeights(centralDegrees),
                centralColor, lineWidth, false);
        }
        if (this.outline) {
            this.#addLine({ umbralTrack: 'outline' }, this.outline, limitColor, lineWidth, true);
        }
    }

    #addLine(id, positions, color, width, loop) {
        this.#linePrimitives.push(this.#collection.add(new Cesium.GroundPolylinePrimitive({
            geometryInstances: new Cesium.GeometryInstance({
                id,
                geometry: new Cesium.GroundPolylineGeometry({ positions, width, loop, arcType: Cesium.ArcType.GEODESIC }),
                attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
            }),
            appearance: new Cesium.PolylineColorAppearance(),
            asynchronous: true,
        })));
    }

    destroy() {
        this.#scene.preRender.removeEventListener(this.#update, this);
        this.#parent.remove(this.#collection); // destroys it and everything in it
        this.#marksParent.remove(this.#marks);
    }

    set visible(visible) {
        this.#collection.show = visible;
        this.#marks.show = visible;
    }

    // The clock's window (milliseconds since the epoch), to mark its ends (see above)
    setWindow(start, end) {
        if (this.#window && this.#window[0] === start && this.#window[1] === end) { return; }
        this.#window = [start, end];
        this.#marksDirty = true;
    }

    setHighlighted(on) {
        if (on === this.#highlighted) { return; }
        this.#highlighted = on;
        this.#dirty = true;
    }

    // Whether the document says when the shadow's where (see timeNear())
    get hasAxis() {
        return !!this.#axis;
    }

    // When (milliseconds since the epoch) the shadow's centred on the point of the central
    // line nearest a point (a Cartesian3), or null where the document doesn't say (see
    // above). The line's points are seconds apart, so it's taken as straight between them
    // (and the shadow as going steadily along it), the point projected onto it.
    timeNear(point) {
        if (!this.#axis || !point) { return null; }
        const { i, f } = this.#nearestOnAxis(point);
        const { times } = this.#axis;
        return times[i] + f * (times[i + 1] - times[i]);
    }

    // Where on the central line the point nearest a point is: on the segment from its point i
    // to i + 1, a fraction f of the way along
    #nearestOnAxis(point) {
        const { points } = this.#axis;
        const segment = new Cesium.Cartesian3();
        const offset = new Cesium.Cartesian3();
        let best = Infinity;
        let nearest = { i: 0, f: 0 };
        for (let i = 0; i + 1 < points.length; i++) {
            Cesium.Cartesian3.subtract(points[i + 1], points[i], segment);
            Cesium.Cartesian3.subtract(point, points[i], offset);
            const length2 = Cesium.Cartesian3.magnitudeSquared(segment);
            const f = length2 > 0
                ? Math.min(1, Math.max(0, Cesium.Cartesian3.dot(offset, segment) / length2)) : 0;
            Cesium.Cartesian3.multiplyByScalar(segment, f, segment);
            const distance = Cesium.Cartesian3.distanceSquared(offset, segment);
            if (distance < best) {
                best = distance;
                nearest = { i, f };
            }
        }
        return nearest;
    }

    // The central line's point at a time, by one of its times (`times`: when the shadow's
    // centred on each point, or the umbra reaches or leaves it), and its direction there (a
    // unit vector along the ground), or null outside them
    #axisAt(time, times) {
        const { points } = this.#axis;
        if (!(time > times[0] && time < times.at(-1))) { return null; }
        let i = 0;
        let high = times.length - 1;
        while (high - i > 1) {
            const middle = (i + high) >> 1;
            if (times[middle] <= time) { i = middle; } else { high = middle; }
        }
        const f = (time - times[i]) / (times[i + 1] - times[i]);
        const point = Cesium.Cartesian3.lerp(points[i], points[i + 1], f, new Cesium.Cartesian3());
        this.#scene.globe.ellipsoid.scaleToGeodeticSurface(point, point);
        const up = this.#scene.globe.ellipsoid.geodeticSurfaceNormal(point, new Cesium.Cartesian3());
        const along = Cesium.Cartesian3.subtract(points[i + 1], points[i], new Cesium.Cartesian3());
        Cesium.Cartesian3.subtract(along, Cesium.Cartesian3.multiplyByScalar(up, Cesium.Cartesian3.dot(along, up), new Cesium.Cartesian3()), along);
        if (Cesium.Cartesian3.magnitudeSquared(along) === 0) { return null; }
        return { point, up, along: Cesium.Cartesian3.normalize(along, along) };
    }

    // The point of a line (points, taken as straight between them) nearest a point
    static #nearest(line, point) {
        const segment = new Cesium.Cartesian3();
        const offset = new Cesium.Cartesian3();
        const best = new Cesium.Cartesian3();
        let bestDistance = Infinity;
        for (let i = 0; i + 1 < line.length; i++) {
            Cesium.Cartesian3.subtract(line[i + 1], line[i], segment);
            Cesium.Cartesian3.subtract(point, line[i], offset);
            const length2 = Cesium.Cartesian3.magnitudeSquared(segment);
            const f = length2 > 0 ? Math.min(1, Math.max(0, Cesium.Cartesian3.dot(offset, segment) / length2)) : 0;
            const candidate = Cesium.Cartesian3.add(line[i], Cesium.Cartesian3.multiplyByScalar(segment, f, segment), segment);
            const distance = Cesium.Cartesian3.distanceSquared(candidate, point);
            if (distance < bestDistance) {
                bestDistance = distance;
                Cesium.Cartesian3.clone(candidate, best);
            }
        }
        return best;
    }

    // The mark across the track at a time, where the umbra's reaching the central line then
    // (`times`: the axis's enters) or leaving it (its leaves): see above. Its points (a
    // limit's side's end, the central line's point, the other side's end), or null where
    // there's none.
    #markAt(time, times) {
        const at = this.#axisAt(time, times);
        if (!at) { return null; }
        const { point, up, along } = at;
        // Across the track, at right angles to the central line, toward the northern limit
        const across = Cesium.Cartesian3.normalize(Cesium.Cartesian3.cross(up, along, new Cesium.Cartesian3()), new Cesium.Cartesian3());
        const [north, south] = this.#limits.map(line => UmbralTrack.#nearest(line, point));
        const toNorth = Cesium.Cartesian3.subtract(north, point, new Cesium.Cartesian3());
        if (Cesium.Cartesian3.dot(toNorth, across) < 0) { Cesium.Cartesian3.negate(across, across); }
        const northDistance = Cesium.Cartesian3.distance(north, point);
        const southDistance = Cesium.Cartesian3.distance(south, point);
        const beyond = (northDistance + southDistance) / 2;
        // A point x along the mark (from the central line, toward the northern limit) and y
        // across it (along the central line), in meters
        const at2 = (x, y) => {
            const p = Cesium.Cartesian3.clone(point);
            Cesium.Cartesian3.add(p, Cesium.Cartesian3.multiplyByScalar(across, x, new Cesium.Cartesian3()), p);
            Cesium.Cartesian3.add(p, Cesium.Cartesian3.multiplyByScalar(along, y, new Cesium.Cartesian3()), p);
            return this.#scene.globe.ellipsoid.scaleToGeodeticSurface(p, p);
        };
        const northEnd = northDistance + beyond;
        const southEnd = southDistance + beyond;
        // The pill: as long as the line, rounded at its ends
        const radius = (northEnd + southEnd) * PILL_WIDTH / 2;
        const pill = [];
        for (let i = 0; i <= PILL_CAP_STEPS; i++) {
            const angle = -Math.PI / 2 + (Math.PI * i) / PILL_CAP_STEPS;
            pill.push(at2(northEnd - radius + radius * Math.cos(angle), radius * Math.sin(angle)));
        }
        for (let i = 0; i <= PILL_CAP_STEPS; i++) {
            const angle = Math.PI / 2 + (Math.PI * i) / PILL_CAP_STEPS;
            pill.push(at2(-southEnd + radius + radius * Math.cos(angle), radius * Math.sin(angle)));
        }
        return { line: [at2(northEnd, 0), point, at2(-southEnd, 0)], pill,
            frame: { point, across, along, from: -southEnd + radius, to: northEnd - radius, radius } };
    }

    #updateMarks() {
        if (!this.#marksDirty || !this.#marksReady || !this.#marks.show) { return; }
        this.#marksDirty = false;
        for (const primitive of this.#marksPrimitives) { this.#marks.remove(primitive); } // destroys it
        this.#marksPrimitives = [];
        this.#markFrames = [];
        if (!this.#axis || !this.#limits || !this.#window) { return; }
        const [start, end] = this.#window;
        const marks = [this.#markAt(start, this.#axis.enters), this.#markAt(end, this.#axis.leaves)]
            .map((mark, end) => mark && { ...mark, end }).filter(Boolean);
        this.#markFrames = marks.map(({ end, frame }) => ({ end, frame }));
        if (!marks.length) { return; }
        const { color, width } = this.#marksStyle;
        const { shown, hovered, dragging } = this.#handles;
        const outline = (positions, loop, end) => new Cesium.GeometryInstance({
            id: { windowMark: end },
            geometry: new Cesium.GroundPolylineGeometry({ positions, width, loop, arcType: Cesium.ArcType.GEODESIC }),
            attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
        });
        if (shown) {
            // The pills' fills, then their outlines over them
            this.#marksPrimitives.push(this.#marks.add(new Cesium.GroundPrimitive({
                geometryInstances: marks.map(({ pill, end }) => new Cesium.GeometryInstance({
                    id: { windowMark: end },
                    geometry: new Cesium.PolygonGeometry({
                        polygonHierarchy: new Cesium.PolygonHierarchy(pill),
                        vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
                    }),
                    attributes: {
                        color: Cesium.ColorGeometryInstanceAttribute.fromColor(
                            end === hovered || end === dragging ? this.#highlightColor : this.#color),
                    },
                })),
                appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
                asynchronous: false,
            })));
        }
        this.#marksPrimitives.push(this.#marks.add(new Cesium.GroundPolylinePrimitive({
            geometryInstances: marks.map(({ line, pill, end }) => outline(shown ? pill : line, shown, end)),
            appearance: new Cesium.PolylineColorAppearance(),
            asynchronous: false,
        })));
    }

    // Show the window's marks as handles (pills: see above), or as lines; `hovered` and
    // `dragging`: which handle is (0 for the window's start, 1 for its end, or null), lit
    // like the track
    setHandles(shown, hovered = null, dragging = null) {
        const handles = this.#handles;
        if (handles.shown === shown && handles.hovered === hovered && handles.dragging === dragging) { return; }
        this.#handles = { shown, hovered, dragging };
        this.#marksDirty = true;
    }

    // Which of the window's handles (0 or 1) a point on the ground (a Cartesian3) is on, or
    // within `slop` meters of, while they're shown, or null. Found by where the point is, not
    // by picking: Cesium picks the track's lines over the handles where they cross, though
    // the handles are drawn over them.
    handleAt(point, slop = 0) {
        if (!this.#handles.shown || !point) { return null; }
        const offset = new Cesium.Cartesian3();
        for (const { end, frame } of this.#markFrames) {
            const { point: centre, across, along, from, to, radius } = frame;
            Cesium.Cartesian3.subtract(point, centre, offset);
            const x = Cesium.Cartesian3.dot(offset, across);
            const y = Cesium.Cartesian3.dot(offset, along);
            const nearest = Math.min(to, Math.max(from, x)); // on the pill's spine
            if (Math.hypot(x - nearest, y) <= radius + slop) { return end; }
        }
        return null;
    }

    // When the window's end (0: its start, 1: its end) would be, in ms, for its mark to be at
    // the point of the central line nearest a point (a Cartesian3): when the umbra reaches
    // that point (for the start) or leaves it (for the end). Null where the document doesn't
    // say. For dragging the window handles (see above).
    endTimeNear(point, end) {
        if (!this.#axis || !point) { return null; }
        const { i, f } = this.#nearestOnAxis(point);
        const times = end === 0 ? this.#axis.enters : this.#axis.leaves;
        return times[i] + f * (times[i + 1] - times[i]);
    }

    // When the window's end `to` would be, in ms, for its mark to be where end `from`'s is at
    // a time (ends as above), or null where the document doesn't say
    endTimeAs(time, from, to) {
        if (!this.#axis) { return null; }
        const { enters, leaves } = this.#axis;
        const times = from === 0 ? enters : leaves;
        const toTimes = to === 0 ? enters : leaves;
        if (!(time >= times[0] && time <= times.at(-1))) { return null; }
        let i = 0;
        let high = times.length - 1;
        while (high - i > 1) {
            const middle = (i + high) >> 1;
            if (times[middle] <= time) { i = middle; } else { high = middle; }
        }
        const f = times[i + 1] > times[i] ? (time - times[i]) / (times[i + 1] - times[i]) : 0;
        return toTimes[i] + f * (toTimes[i + 1] - toTimes[i]);
    }

    // Whether what the scene picked at a point on the screen is the track (its fill or lines,
    // or the window's marks: just off a handle, still the track)
    owns(picked) {
        return !!picked && (picked.primitive === this.#fillPrimitive || this.#linePrimitives.includes(picked.primitive)
            || this.#marksPrimitives.includes(picked.primitive));
    }

    #update() {
        this.#updateMarks();
        if (!this.#dirty || !this.#fillPrimitive?.ready) { return; }
        this.#dirty = false;
        const color = this.#highlighted ? this.#highlightColor : this.#color;
        for (const id of this.#fillIds) {
            const attributes = this.#fillPrimitive.getGeometryInstanceAttributes(id);
            attributes.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attributes.color);
        }
    }
}
