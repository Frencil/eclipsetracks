// Many events' tracks on the globe at once (the globe's 'tracks' mode: see globe.js), drawn
// from their low-fidelity outlines (lib/outlines.js) as semi-transparent fills on the
// surface (of flat terrain: the globe always uses it in this mode).
//
// Built for thousands of tracks. Each century's tracks are one primitive, built once (on
// Cesium's workers) the first time any of them is wanted, holding every track of that
// century with its own color and visibility. Everything after that is a change to those:
// showing a different set of tracks only shows and hides them, and highlighting one only
// recolors it, both applied on the GPU in place, without rebuilding anything. Changes are
// applied once a frame, just before it's drawn, however many come in between.
//
// The highlighted track is also outlined: a polyline primitive of its own, built (at once,
// on this thread: it's small) when it's highlighted. Polygon outlines are always 1px wide in
// WebGL, so this is a separate line.

import { centuryOf, loadCentury } from './outlines.js';

const Cesium = window.Cesium;

// Fills: as the track's fill on an event's page (eclipsescraper's TRACK_FILL_RGBA), then
// more opaque while highlighted
const FILL = Cesium.Color.fromBytes(0, 0, 0, 90);
const HIGHLIGHT_FILL = Cesium.Color.BLACK.withAlpha(0.7);
const OUTLINE_WIDTH = 2;

export class ManyTracks {
    #scene;
    #outlineColor;
    #collection = new Cesium.PrimitiveCollection();
    #centuries = new Map(); // century => { primitive, shown: Map<iso, boolean>, outlines, synced }
    #loading = new Map(); // century => promise, while its outlines load
    #wanted = new Set(); // isos to show
    #dirty = false; // whether #wanted has changed since it was last applied
    #highlighted = null; // { iso, outline: primitive } or null
    #ours = new Set(); // our primitives, for picking

    // scene: the Cesium scene to draw in; outlineColor: a Cesium color for highlight outlines
    constructor(scene, outlineColor) {
        this.#scene = scene;
        this.#outlineColor = outlineColor;
        scene.primitives.add(this.#collection);
        scene.preRender.addEventListener(this.#update, this);
    }

    destroy() {
        this.#scene.preRender.removeEventListener(this.#update, this);
        this.#scene.primitives.remove(this.#collection); // destroys it and everything in it
    }

    set visible(visible) {
        this.#collection.show = visible;
    }

    // Show exactly these events' tracks (see eclipses.svelte.js for events). Centuries not
    // built yet are loaded and built; the rest only changes what's shown.
    show(events) {
        this.#wanted = new Set(events.map(event => event.iso));
        this.#dirty = true;
        const centuries = new Set(events.map(event => centuryOf(event.year)));
        for (const century of centuries) {
            if (this.#centuries.has(century) || this.#loading.has(century)) { continue; }
            const loading = loadCentury(century).then(outlines => {
                if (this.#collection.isDestroyed()) { return; }
                this.#build(century, outlines);
            }).catch(err => {
                console.warn('Unable to load track outlines for ' + century + ': ' + err);
            }).finally(() => {
                this.#loading.delete(century);
            });
            this.#loading.set(century, loading);
        }
    }

    // Whether any tracks are still being loaded or built
    get busy() {
        if (this.#loading.size) { return true; }
        for (const { primitive } of this.#centuries.values()) {
            if (!primitive.ready) { return true; }
        }
        return false;
    }

    // The iso of the track drawn at a point on the screen, if any (only shown tracks are)
    pick(position) {
        const picked = this.#scene.pick(position);
        return picked && this.#ours.has(picked.primitive) ? picked.id : null;
    }

    // Highlight a track by iso (null for none): more opaque, and outlined
    highlight(iso) {
        if (iso === (this.#highlighted?.iso ?? null)) { return; }
        if (this.#highlighted) {
            this.#setColor(this.#highlighted.iso, FILL);
            this.#removeOutline();
        }
        this.#highlighted = null;
        const century = iso && this.#centuryHolding(iso);
        if (!century) { return; }
        this.#setColor(iso, HIGHLIGHT_FILL);
        const outline = this.#buildOutline(iso, century.outlines.get(iso));
        this.#highlighted = { iso, outline };
    }

    // One primitive with every track of a century, shown or not as currently wanted
    #build(century, outlines) {
        const instances = [];
        const shown = new Map();
        for (const [iso, degrees] of outlines) {
            const visible = this.#wanted.has(iso);
            shown.set(iso, visible);
            instances.push(new Cesium.GeometryInstance({
                id: iso,
                geometry: new Cesium.PolygonGeometry({
                    polygonHierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(degrees)),
                    height: 0,
                    arcType: Cesium.ArcType.GEODESIC,
                    vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
                }),
                attributes: {
                    color: Cesium.ColorGeometryInstanceAttribute.fromColor(FILL),
                    show: new Cesium.ShowGeometryInstanceAttribute(visible),
                },
            }));
        }
        const primitive = new Cesium.Primitive({
            geometryInstances: instances,
            appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
            asynchronous: true,
        });
        this.#collection.add(primitive);
        this.#ours.add(primitive);
        // `synced`: whether its tracks' visibility has been brought up to date since it was
        // ready (instances can only be changed once it is)
        this.#centuries.set(century, { primitive, shown, outlines, synced: false });
    }

    // Before each frame: bring each ready century's visibility up to date, if what's wanted
    // has changed (or the century has just become ready)
    #update() {
        const dirty = this.#dirty;
        this.#dirty = false;
        for (const century of this.#centuries.values()) {
            if (!century.primitive.ready || (!dirty && century.synced)) { continue; }
            century.synced = true;
            for (const [iso, visible] of century.shown) {
                const wanted = this.#wanted.has(iso);
                if (wanted === visible) { continue; }
                const attributes = century.primitive.getGeometryInstanceAttributes(iso);
                attributes.show = Cesium.ShowGeometryInstanceAttribute.toValue(wanted, attributes.show);
                century.shown.set(iso, wanted);
            }
        }
    }

    #centuryHolding(iso) {
        for (const century of this.#centuries.values()) {
            if (century.primitive.ready && century.shown.get(iso)) { return century; }
        }
        return null;
    }

    #setColor(iso, color) {
        const century = this.#centuryHolding(iso);
        if (!century) { return; }
        const attributes = century.primitive.getGeometryInstanceAttributes(iso);
        attributes.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attributes.color);
    }

    #buildOutline(iso, degrees) {
        const positions = Cesium.Cartesian3.fromDegreesArray([...degrees, degrees[0], degrees[1]]);
        const outline = new Cesium.Primitive({
            geometryInstances: new Cesium.GeometryInstance({
                id: iso,
                geometry: new Cesium.PolylineGeometry({
                    positions,
                    width: OUTLINE_WIDTH,
                    arcType: Cesium.ArcType.GEODESIC,
                    vertexFormat: Cesium.PolylineColorAppearance.VERTEX_FORMAT,
                }),
                attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(this.#outlineColor) },
            }),
            appearance: new Cesium.PolylineColorAppearance({ translucent: false }),
            asynchronous: false,
        });
        this.#collection.add(outline);
        this.#ours.add(outline);
        return outline;
    }

    #removeOutline() {
        const { outline } = this.#highlighted;
        this.#ours.delete(outline);
        this.#collection.remove(outline); // destroys it
    }
}
