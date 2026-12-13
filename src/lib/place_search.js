// Searching for places, for our search box in the globe's toolbar (see SearchBox.svelte), in
// place of Cesium's Geocoder widget, with the same services and results: Cesium ion's
// geocoder, after Cesium's own reading of a typed "longitude, latitude[, height]". The data
// credits of whatever's shown (suggestions, or the place flown to) go in Cesium's credits,
// as the services ask, until the next search, or the box is cleared.

// How far above a place found as a point (or a rectangle of no size) the camera goes, in
// meters (as Cesium's Geocoder does, on our flat terrain)
const POINT_HEIGHT = 1000;
// Suggestions shown at most, as Cesium's Geocoder gathers them
const SUGGESTIONS = 5;

export function createPlaceSearch(viewer) {
    const scene = viewer.scene;
    const services = [
        new Cesium.CartographicGeocoderService(),
        new Cesium.IonGeocoderService({ scene }),
    ];
    let credits = [];
    let latest = 0; // the latest request: older ones' answers are dropped

    function clearCredits() {
        if (!scene.isDestroyed()) {
            for (const credit of credits) { scene.frameState.creditDisplay.removeStaticCredit(credit); }
        }
        credits = [];
    }
    function showCredits(results, service) {
        let any = false;
        for (const result of results) {
            for (const credit of Cesium.GeocoderService.getCreditsFromResult(result) ?? []) {
                credits.push(credit);
                any = true;
            }
        }
        if (!any && service.credit) { credits.push(service.credit); }
        for (const credit of credits) { scene.frameState.creditDisplay.addStaticCredit(credit); }
    }

    // Results ({ displayName, destination }) for a query from the first service with any (at
    // most `limit`), or [] (also for a query overtaken by a later one, as `stale`)
    async function geocode(query, type, limit) {
        const request = ++latest;
        clearCredits();
        if (!query.trim()) { return []; }
        for (const service of services) {
            let results;
            try {
                results = await service.geocode(query, type);
            } catch (error) {
                console.warn('Place search failed: ' + error);
                continue;
            }
            if (request !== latest || scene.isDestroyed()) { return []; }
            if (results?.length) {
                results = results.slice(0, limit);
                showCredits(results, service);
                return results;
            }
        }
        return [];
    }

    return {
        // Places matching what's typed so far, to pick from
        suggest: query => geocode(query, Cesium.GeocodeType.AUTOCOMPLETE, SUGGESTIONS),
        // The place best matching a query, or null
        search: async query => (await geocode(query, Cesium.GeocodeType.SEARCH, 1))[0] ?? null,
        // Fly the camera to a place found: over a rectangle so it's all in view, or a point
        // from above
        async flyTo({ destination }) {
            const ellipsoid = scene.ellipsoid;
            let target;
            if (destination instanceof Cesium.Rectangle
                && !(Cesium.Math.equalsEpsilon(destination.south, destination.north, Cesium.Math.EPSILON7)
                     && Cesium.Math.equalsEpsilon(destination.east, destination.west, Cesium.Math.EPSILON7))) {
                try {
                    target = ellipsoid.cartographicToCartesian(
                        await Cesium.computeFlyToLocationForRectangle(destination, scene));
                } catch {
                    target = destination;
                }
            } else {
                const point = destination instanceof Cesium.Rectangle
                    ? Cesium.Rectangle.center(destination)
                    : ellipsoid.cartesianToCartographic(destination);
                point.height += POINT_HEIGHT;
                target = ellipsoid.cartographicToCartesian(point);
            }
            if (scene.isDestroyed()) { return; }
            scene.camera.flyTo({ destination: target, endTransform: Cesium.Matrix4.IDENTITY });
        },
        clear() {
            latest++;
            clearCredits();
        },
    };
}
