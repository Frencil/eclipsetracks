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
// central line nearest any point (see timeNear()).

import { stripPieces } from './strips.js';

const Cesium = window.Cesium;

const FILL_ALPHA = 0.2;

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
    #axis = null; // the central line's points with their times: { points: [Cartesian3], times: [ms] }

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
    // limitColor and centralColor (Cesium colors) and lineWidth.
    constructor(scene, parent, czml, { highlight, limitColor, centralColor, lineWidth }) {
        this.#scene = scene;
        this.#parent = parent;
        parent.add(this.#collection);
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
            if (times.every(Number.isFinite)) { this.#axis = { points, times }; }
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
    }

    set visible(visible) {
        this.#collection.show = visible;
    }

    setHighlighted(on) {
        if (on === this.#highlighted) { return; }
        this.#highlighted = on;
        this.#dirty = true;
    }

    // When (milliseconds since the epoch) the shadow's centred on the point of the central
    // line nearest a point (a Cartesian3), or null where the document doesn't say (see
    // above). The line's points are seconds apart, so it's taken as straight between them
    // (and the shadow as going steadily along it), the point projected onto it.
    timeNear(point) {
        if (!this.#axis || !point) { return null; }
        const { points, times } = this.#axis;
        const segment = new Cesium.Cartesian3();
        const offset = new Cesium.Cartesian3();
        let best = Infinity;
        let time = null;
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
                time = times[i] + f * (times[i + 1] - times[i]);
            }
        }
        return time;
    }

    // Whether what the scene picked at a point on the screen is the track (its fill or lines)
    owns(picked) {
        return !!picked && (picked.primitive === this.#fillPrimitive || this.#linePrimitives.includes(picked.primitive));
    }

    #update() {
        if (!this.#dirty || !this.#fillPrimitive?.ready) { return; }
        this.#dirty = false;
        const color = this.#highlighted ? this.#highlightColor : this.#color;
        for (const id of this.#fillIds) {
            const attributes = this.#fillPrimitive.getGeometryInstanceAttributes(id);
            attributes.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attributes.color);
        }
    }
}
