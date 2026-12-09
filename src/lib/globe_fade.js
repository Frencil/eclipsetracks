// A black cover over just the globe and its atmosphere's glow (not the stars around them),
// faded in and out with CSS to hide changes to the globe (see globe.js's fadeTo()). Cesium
// itself can fade the globe's surface (globe translucency) but not its glow, nor what's drawn
// on the globe.
//
// The cover is the globe's silhouette, grown to take in the glow, drawn into a canvas over
// Cesium's after every frame while it shows, so it follows the camera. Its edge is blurred,
// as the glow's is. Where the silhouette can't be drawn (the camera inside the glow, or part
// of the silhouette behind the camera), the cover is the whole canvas.

const Cesium = window.Cesium;

// The sky atmosphere reaches 1.025 times the globe's radii; this, less the blur's inner half,
// covers it and the globe's limb
const COVER_SCALE = 1.04;
// The blur, as a fraction of the cover's radius on screen
const BLUR = 0.04;
const SEGMENTS = 96;

const scratch = {
    center: new Cesium.Cartesian3(),
    normal: new Cesium.Cartesian3(),
    u: new Cesium.Cartesian3(),
    v: new Cesium.Cartesian3(),
    point: new Cesium.Cartesian3(),
    offset: new Cesium.Cartesian3(),
    window: new Cesium.Cartesian2(),
};

export class GlobeFade {
    #scene;
    #overlay;
    #context;
    #removeListener;
    #drawing = false; // whether the cover is (or is becoming) visible

    constructor(viewer) {
        this.#scene = viewer.scene;
        const overlay = this.#overlay = document.createElement('canvas');
        overlay.setAttribute('aria-hidden', 'true');
        Object.assign(overlay.style, {
            position: 'absolute', inset: '0', width: '100%', height: '100%',
            pointerEvents: 'none', opacity: '0',
        });
        // Over Cesium's canvas, under its credits
        viewer.canvas.after(overlay);
        this.#context = overlay.getContext('2d');
        overlay.addEventListener('transitionend', () => {
            if (overlay.style.opacity === '0') { this.#drawing = false; }
        });
        this.#removeListener = this.#scene.postRender.addEventListener(() => this.#draw());
    }

    // Fade the cover in (covered) or out, over the given milliseconds
    fade(covered, ms, easing) {
        if (covered) {
            this.#drawing = true;
            this.#draw();
        }
        this.#overlay.style.transition = ms ? 'opacity ' + ms + 'ms ' + easing : '';
        this.#overlay.style.opacity = covered ? '1' : '0';
        if (!covered && !ms) { this.#drawing = false; }
    }

    destroy() {
        this.#removeListener();
        this.#overlay.remove();
    }

    #draw() {
        if (!this.#drawing) { return; }
        const overlay = this.#overlay;
        const context = this.#context;
        const width = overlay.clientWidth;
        const height = overlay.clientHeight;
        if (overlay.width !== width || overlay.height !== height) {
            overlay.width = width;
            overlay.height = height;
        }
        context.clearRect(0, 0, width, height);
        context.fillStyle = 'black';

        const points = this.#silhouette();
        if (!points) {
            context.fillRect(0, 0, width, height);
            return;
        }

        // The blur scales with the cover's size on screen
        let x = 0;
        let y = 0;
        for (const point of points) { x += point.x; y += point.y; }
        x /= points.length;
        y /= points.length;
        let radius = 0;
        for (const point of points) { radius += Math.hypot(point.x - x, point.y - y); }
        radius /= points.length;
        const blur = Math.max(2, radius * BLUR);

        // A blurred fill: the shape drawn off the canvas, its blurred shadow cast onto it
        // (a canvas's own filter isn't supported everywhere)
        const offset = width + 4 * blur;
        context.save();
        context.shadowColor = 'black';
        context.shadowBlur = blur;
        context.shadowOffsetX = offset;
        context.beginPath();
        context.moveTo(points[0].x - offset, points[0].y);
        for (let i = 1; i < points.length; i++) { context.lineTo(points[i].x - offset, points[i].y); }
        context.closePath();
        context.fill();
        context.restore();
    }

    // The cover's outline on screen: the silhouette of a sphere (the globe, grown by
    // COVER_SCALE) seen from the camera, or null where it can't be drawn
    #silhouette() {
        const scene = this.#scene;
        const camera = scene.camera.positionWC;
        const radius = Cesium.Ellipsoid.WGS84.maximumRadius * COVER_SCALE;
        const distance = Cesium.Cartesian3.magnitude(camera);
        if (distance <= radius) { return null; }

        // The silhouette is the circle where lines from the camera touch the sphere: around
        // the camera's direction from the globe's centre, at R²/d along it, of radius
        // R·√(1 − R²/d²)
        const k = (radius * radius) / (distance * distance);
        const center = Cesium.Cartesian3.multiplyByScalar(camera, k, scratch.center);
        const circleRadius = radius * Math.sqrt(1 - k);
        const normal = Cesium.Cartesian3.normalize(camera, scratch.normal);
        const axis = Math.abs(normal.z) < 0.9 ? Cesium.Cartesian3.UNIT_Z : Cesium.Cartesian3.UNIT_X;
        const u = Cesium.Cartesian3.normalize(Cesium.Cartesian3.cross(normal, axis, scratch.u), scratch.u);
        const v = Cesium.Cartesian3.cross(normal, u, scratch.v);

        const points = [];
        for (let i = 0; i < SEGMENTS; i++) {
            const angle = (2 * Math.PI * i) / SEGMENTS;
            const point = Cesium.Cartesian3.multiplyByScalar(u, circleRadius * Math.cos(angle), scratch.point);
            Cesium.Cartesian3.add(point, Cesium.Cartesian3.multiplyByScalar(v, circleRadius * Math.sin(angle), scratch.offset), point);
            Cesium.Cartesian3.add(point, center, point);
            const onScreen = scene.cartesianToCanvasCoordinates(point, scratch.window);
            if (!onScreen) { return null; }
            points.push({ x: onScreen.x, y: onScreen.y });
        }
        return points;
    }
}
