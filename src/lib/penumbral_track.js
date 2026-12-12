// An event's penumbral track on the globe (see globe.js): its lines, every 5% of eclipse
// magnitude (the scraper's penumbral_track_czml()), and the bands between them, shown as
// many as the view has room for (a level: every 5%, 10% or 20%).
//
// Built like the many tracks (many_tracks.js), not as Cesium entities. Entities are slow
// to change: recolouring one (to highlight it) makes Cesium rebuild every shape batched with
// it, on its workers, which takes seconds for shapes clamped to the ground, and does again on
// every change, so pointing at bands as they rebuild never caught up. Instead, the lines are
// one primitive and each band another (see below), built once, up front (on Cesium's
// workers), every level's bands included, each line and band with its own colour and visibility. Everything
// after that (changing level, highlighting a band) only changes those, on the GPU, in place.
// Changes are applied once a frame, just before it's drawn, however many come in between,
// and only once the primitives are ready.
//
// Clamped to the ground, in the collection given (see globe.js for how layers are ordered):
// the bands, then the lines over them.
//
// The bands are made from the lines: on each side, the band between two lines shown next to
// each other is the outer one, then the inner one back, joined at their ends. The innermost
// one shown on both sides is the northern line, then the southern one back, with the umbral
// track's fill cut out (see shadow_band.js: where the umbral track pokes out of it at both
// ends, that leaves it in two parts), so bands overlap neither each other nor the
// umbral track, and the lines edge them exactly. Each band is made in pieces along its
// length (see strips.js), as Cesium can't fill shapes as long as most of them in one. Each side's band is a band of its own (so
// pointing at the northern 40–50% band highlights only it); the innermost is one band, all
// the way round the umbral track. Where the innermost line's limits aren't one of each (one
// missing, as where the penumbra covers a pole or runs along the sunrise or sunset line, or
// broken), the document has the area that magnitude sweeps instead (the scraper's
// penumbral_track_czml()), outlined by its two sides, and the innermost band is that, with
// the umbral track's fill cut out alike. Bands deepen toward the umbra (see globe.js), but every
// band highlights alike, in the highlight colour (at its own opacity), so even the faintest
// stand out highlighted. (Where a limit is broken into several lines, only its
// longest is used for bands.)

import { cutHierarchies } from './shadow_band.js';
import { densify, stripPieces } from './strips.js';

const Cesium = window.Cesium;

export class PenumbralTrack {
    #scene;
    #parent;
    #collection = new Cesium.PrimitiveCollection();
    #lines = []; // { id: { line }, magnitude, side, show }
    // { level, magnitude, upTo (the next line's magnitude, or null for the innermost band),
    //   side ('north', 'south', or null for the innermost), ... }
    #bands = [];
    #linePrimitive = null;
    #fillPrimitives = new Set(); // the bands' (each band's primitive is its .primitive)
    #level = null;
    #dirty = true; // whether shows or colours have changed since they were last applied

    // scene: the Cesium scene; parent: the primitive collection to draw in. czml: the
    // penumbral track's document. umbralFill:
    // the umbral track's fill outline (Cartesian3s), or null. Options: levels (percents,
    // finest first), lineColor and lineWidth, fill (a Cesium color: the bands' colour, at
    // the opacity each adds at alphaLevel percent apart), highlight (a Cesium color: every
    // band's highlighted colour, opacity and all) and alphaLevel.
    constructor(scene, parent, czml, umbralFill, { levels, lineColor, lineWidth, fill, highlight, alphaLevel }) {
        this.#scene = scene;
        this.#parent = parent;
        parent.add(this.#collection);
        scene.preRender.addEventListener(this.#update, this);

        const limits = new Map(); // magnitude => { north: positions, south: positions }
        const areas = new Map(); // magnitude => { north: positions, south: positions }
        const lineInstances = [];
        for (const packet of czml) {
            const area = packet.properties?.area;
            if (area?.north && area?.south) {
                areas.set(packet.properties.magnitude, {
                    north: Cesium.Cartesian3.fromDegreesArrayHeights(area.north),
                    south: Cesium.Cartesian3.fromDegreesArrayHeights(area.south),
                });
                continue;
            }
            const degrees = packet.polyline?.positions?.cartographicDegrees;
            const magnitude = packet.properties?.magnitude;
            const side = packet.id?.match(/_(north|south)_line_/)?.[1];
            if (!degrees || magnitude === undefined || !side) { continue; }
            this.stepKm ??= packet.properties.stepKm ?? null;
            const positions = Cesium.Cartesian3.fromDegreesArrayHeights(degrees);
            const line = { id: null, magnitude, side, show: false };
            line.id = { line };
            this.#lines.push(line);
            if (!limits.has(magnitude)) { limits.set(magnitude, {}); }
            const limit = limits.get(magnitude);
            if (!limit[side] || positions.length > limit[side].length) { limit[side] = positions; }
            lineInstances.push(new Cesium.GeometryInstance({
                id: line.id,
                geometry: new Cesium.GroundPolylineGeometry({ positions, width: lineWidth, arcType: Cesium.ArcType.GEODESIC }),
                attributes: {
                    color: Cesium.ColorGeometryInstanceAttribute.fromColor(lineColor),
                    show: new Cesium.ShowGeometryInstanceAttribute(false),
                },
            }));
        }
        this.stepKm ??= null;
        // A magnitude with an area but no lines still has its band
        for (const magnitude of areas.keys()) {
            if (!limits.has(magnitude)) { limits.set(magnitude, {}); }
        }

        const ellipsoid = scene.globe.ellipsoid;
        const umbra = umbralFill && densify(umbralFill, 200, ellipsoid);
        const magnitudes = [...limits.keys()].sort((a, b) => a - b);
        for (const level of levels) {
            const shown = magnitudes.filter(magnitude => magnitude % level === 0);
            shown.forEach((magnitude, i) => {
                const inner = shown[i + 1];
                const outer = limits.get(magnitude);
                const alpha = 1 - (1 - fill.alpha) ** ((magnitude + level) / alphaLevel);
                const addBand = (side, from, to, hierarchies) => {
                    if (!hierarchies.length) { return; }
                    this.#bands.push({
                        level,
                        magnitude: from,
                        upTo: to,
                        side,
                        color: fill.withAlpha(alpha),
                        highlightColor: highlight,
                        highlighted: false,
                        show: false,
                        parts: hierarchies.map(polygonHierarchy => ({ polygonHierarchy, id: null })),
                    });
                };
                if (inner === undefined) {
                    // The area between the limits, or, where the document has it, the area
                    // swept (where they aren't one of each)
                    const area = areas.get(magnitude) ?? outer;
                    const pieces = area.north && area.south ? stripPieces(area.north, area.south, { ellipsoid }) : [];
                    addBand(null, magnitude, null, pieces.flatMap(piece => (umbra
                        ? cutHierarchies(piece, umbra, ellipsoid) : [new Cesium.PolygonHierarchy(piece)])));
                    return;
                }
                for (const side of ['north', 'south']) {
                    const [a, b] = [outer[side], limits.get(inner)[side]];
                    if (!a || !b) { continue; }
                    addBand(side, magnitude, inner,
                        stripPieces(a, b, { ellipsoid }).map(piece => new Cesium.PolygonHierarchy(piece)));
                }
            });
        }
        // Each band is a primitive of its own: Cesium colours each pixel of a ground primitive
        // from whichever of its shapes' volumes (walls reaching far above and below the
        // ground) is drawn over the pixel first, and seen obliquely a band's volume covers its
        // neighbours' pixels, so bands sharing a primitive would take each other's colours
        // (most visibly, a highlighted band's) in jagged patches
        for (const band of this.#bands) {
            const instances = [];
            for (const part of band.parts) {
                part.id = { band };
                instances.push(new Cesium.GeometryInstance({
                    id: part.id,
                    geometry: new Cesium.PolygonGeometry({
                        polygonHierarchy: part.polygonHierarchy,
                        vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
                    }),
                    attributes: {
                        color: Cesium.ColorGeometryInstanceAttribute.fromColor(band.color),
                        show: new Cesium.ShowGeometryInstanceAttribute(false),
                    },
                }));
            }
            // Bands first, so lines are drawn over them
            band.primitive = this.#collection.add(new Cesium.GroundPrimitive({
                geometryInstances: instances,
                appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
                asynchronous: true,
            }));
            this.#fillPrimitives.add(band.primitive);
        }
        if (lineInstances.length) {
            this.#linePrimitive = this.#collection.add(new Cesium.GroundPolylinePrimitive({
                geometryInstances: lineInstances,
                appearance: new Cesium.PolylineColorAppearance(),
                asynchronous: true,
            }));
        }
    }

    destroy() {
        this.#scene.preRender.removeEventListener(this.#update, this);
        this.#parent.remove(this.#collection); // destroys it and everything in it
    }

    set visible(visible) {
        this.#collection.show = visible;
    }

    // Every band (of every level), each known (as a feature: see globe.js) by itself:
    // { level, magnitude, upTo, side, show, ... }
    get bands() {
        return this.#bands;
    }

    // Show the lines and bands of a level (a percent of the levels given)
    setLevel(level) {
        if (level === this.#level) { return; }
        this.#level = level;
        for (const line of this.#lines) { line.show = line.magnitude % level === 0; }
        for (const band of this.#bands) { band.show = band.level === level; }
        this.#dirty = true;
    }

    setHighlighted(band, on) {
        if (band.highlighted === on) { return; }
        band.highlighted = on;
        this.#dirty = true;
    }

    // The band drawn at a point on the screen, if any, from what the scene picked there: a
    // band's, or a line's (the band it's the outer edge of, on its side, at the level shown)
    bandAt(picked) {
        const id = picked?.id;
        if (!id || (!this.#fillPrimitives.has(picked.primitive) && picked.primitive !== this.#linePrimitive)) {
            return null;
        }
        if (id.band) { return id.band; }
        const line = id.line;
        if (!line) { return null; }
        return this.#bands.find(band => band.level === this.#level && band.magnitude === line.magnitude
            && (band.side === line.side || band.side === null)) ?? null;
    }

    // Before each frame: bring the primitives' shows and colours up to date, once they're
    // ready (instances can only be changed then)
    #update() {
        if (!this.#dirty) { return; }
        for (const primitive of this.#fillPrimitives) { if (!primitive.ready) { return; } }
        if (this.#linePrimitive && !this.#linePrimitive.ready) { return; }
        this.#dirty = false;
        for (const line of this.#lines) {
            const attributes = this.#linePrimitive.getGeometryInstanceAttributes(line.id);
            attributes.show = Cesium.ShowGeometryInstanceAttribute.toValue(line.show, attributes.show);
        }
        for (const band of this.#bands) {
            const color = band.highlighted ? band.highlightColor : band.color;
            for (const part of band.parts) {
                const attributes = band.primitive.getGeometryInstanceAttributes(part.id);
                attributes.show = Cesium.ShowGeometryInstanceAttribute.toValue(band.show, attributes.show);
                attributes.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attributes.color);
            }
        }
    }
}
