// A layer of moving areas on the globe (an event's shadow: see globe.js): the polygons of
// a loaded data source's entities, drawn clamped to the ground in a collection of our own,
// so they can be layered with the tracks (see umbral_track.js and penumbral_track.js) in
// any order (Cesium draws its own entities' ground shapes all together).
//
// The entities stay as they're loaded (the data source isn't added to the viewer): an
// entity's polygon gives its outline (a property of the time), colour (a colour
// material's) and granularity, and the entity whether it's shown. Each shown area is drawn
// as a primitive of its own, built at once (on this thread), whenever the time or any of
// the entities changes (as an area's colour does, highlighted), and not otherwise, so a
// paused clock costs nothing. Each area's pick id is its entity.
//
// A primitive each, not one for all: Cesium colours each pixel of a ground primitive from
// whichever of its shapes' volumes (walls reaching far above and below the ground) is drawn
// over the pixel first, and seen obliquely an area's volume covers its neighbours' pixels,
// so areas sharing a primitive would take each other's colours (most visibly, a
// highlighted one's) in jagged patches.
//
// Areas may be outlined (see setOutline()): a line round each, over it, built along with it.

const Cesium = window.Cesium;

export class MovingAreas {
    #scene;
    #parent;
    #collection = new Cesium.PrimitiveCollection();
    #entities;
    #primitives = new Set();
    #time = null; // when the primitive was built for
    #dirty = true;
    #ready = false; // whether Cesium can build ground primitives (and lines) at once yet
    #outline = null; // { entities (an array), color, width }
    #removers;

    // scene: the Cesium scene; parent: the primitive collection to draw in; dataSource: a
    // loaded data source (its entities with polygons are the areas)
    constructor(scene, parent, dataSource) {
        this.#scene = scene;
        this.#parent = parent;
        parent.add(this.#collection);
        this.#entities = dataSource.entities.values.filter(entity => entity.polygon);
        this.#removers = this.#entities.map(entity => entity.definitionChanged.addEventListener(() => {
            this.#dirty = true;
        }));
        scene.preRender.addEventListener(this.#update, this);
        Promise.all([Cesium.GroundPrimitive.initializeTerrainHeights(),
            Cesium.GroundPolylinePrimitive.initializeTerrainHeights()]).then(() => { this.#ready = true; });
    }

    destroy() {
        this.#scene.preRender.removeEventListener(this.#update, this);
        for (const remove of this.#removers) { remove(); }
        this.#parent.remove(this.#collection); // destroys it and its primitive
    }

    set visible(visible) {
        this.#collection.show = visible;
    }

    // Outline areas (some of the entities: an array, empty for none) with a line of a colour
    // and width (pixels)
    setOutline(entities, color, width) {
        const was = this.#outline;
        if (!entities.length && !was) { return; }
        if (was && was.color === color && was.width === width && was.entities.length === entities.length
            && was.entities.every((entity, i) => entity === entities[i])) { return; }
        this.#outline = entities.length ? { entities: [...entities], color, width } : null;
        this.#dirty = true;
    }

    // Whether what the scene picked at a point on the screen is one of these areas
    owns(picked) {
        return !!picked && this.#primitives.has(picked.primitive);
    }

    #update(scene, time) {
        if (!this.#ready || !this.#collection.show) { return; }
        if (!this.#dirty && this.#time && Cesium.JulianDate.equals(time, this.#time)) { return; }
        this.#dirty = false;
        this.#time = Cesium.JulianDate.clone(time, this.#time ?? undefined);
        for (const primitive of this.#primitives) { this.#collection.remove(primitive); } // destroys it
        this.#primitives.clear();
        for (const entity of this.#entities) {
            if (!entity.show || !entity.isAvailable(time)) { continue; }
            const polygon = entity.polygon;
            const hierarchy = polygon.hierarchy?.getValue(time);
            if (!(hierarchy?.positions?.length >= 3)) { continue; }
            const color = polygon.material?.color?.getValue(time) ?? Cesium.Color.BLACK;
            const instance = new Cesium.GeometryInstance({
                id: entity,
                geometry: new Cesium.PolygonGeometry({
                    polygonHierarchy: hierarchy,
                    granularity: polygon.granularity?.getValue(time) ?? Cesium.Math.RADIANS_PER_DEGREE,
                    vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
                }),
                attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
            });
            this.#primitives.add(this.#collection.add(new Cesium.GroundPrimitive({
                geometryInstances: instance,
                appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
                asynchronous: false,
            })));
            if (this.#outline?.entities.includes(entity)) {
                const { color: lineColor, width } = this.#outline;
                this.#primitives.add(this.#collection.add(new Cesium.GroundPolylinePrimitive({
                    geometryInstances: new Cesium.GeometryInstance({
                        id: entity,
                        geometry: new Cesium.GroundPolylineGeometry({
                            positions: hierarchy.positions, width, loop: true, arcType: Cesium.ArcType.GEODESIC,
                        }),
                        attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(lineColor) },
                    }),
                    appearance: new Cesium.PolylineColorAppearance(),
                    asynchronous: false,
                })));
            }
        }
    }
}
