import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);

// CesiumJS is too large to bundle, so it's loaded from Cesium's CDN at the exact version
// installed in node_modules. The CDN names releases major.minor (e.g. 1.147) unless
// there's a patch (e.g. 1.112.1).
const cesiumVersion = require('cesium/package.json').version.replace(/\.0$/, '');
const cesiumBase = 'https://cesium.com/downloads/cesiumjs/releases/' + cesiumVersion + '/Build/Cesium';

// Stamp the Cesium CDN base URL into index.html, and fail production builds if the CDN
// doesn't have the installed version
function cesiumCdn() {
    let command;
    return {
        name: 'eclipsetracks:cesium-cdn',
        configResolved(config) { command = config.command; },
        async buildStart() {
            if (command !== 'build') { return; }
            const url = cesiumBase + '/Cesium.js';
            const res = await fetch(url, { method: 'HEAD' });
            if (!res.ok) {
                throw new Error('Cesium CDN returned HTTP ' + res.status + ' for ' + url);
            }
        },
        transformIndexHtml: {
            order: 'pre',
            handler(html) { return html.replaceAll('__CESIUM_BASE__', cesiumBase); },
        },
    };
}

// Serve czml/ (generated data, not part of the build) in the dev and preview servers.
// In production the deploy script links czml/ into each release next to the build output.
function czmlData() {
    const dir = path.resolve('czml');
    function serve(req, res, next) {
        const file = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
        if (!file.startsWith(dir + path.sep)) { return next(); }
        fs.stat(file, (err, stat) => {
            if (err || !stat.isFile()) { return next(); }
            res.setHeader('Content-Type', file.endsWith('.bin') ? 'application/octet-stream' : 'application/json');
            fs.createReadStream(file).pipe(res);
        });
    }
    return {
        name: 'eclipsetracks:czml-data',
        configureServer(server) { server.middlewares.use('/czml', serve); },
        configurePreviewServer(server) { server.middlewares.use('/czml', serve); },
    };
}

// In development, editing a module under src/lib/ reloads the whole page. Those modules hold
// page-wide state (the Cesium viewer, the event index and selection, caches), and hot-swapping
// one would leave the page with two copies: the components still using the old one and
// anything reloaded using the new. Svelte components still update in place.
function reloadOnLibChange() {
    const lib = path.resolve('src/lib') + path.sep;
    return {
        name: 'eclipsetracks:reload-on-lib-change',
        hotUpdate({ file }) {
            if (this.environment.name !== 'client' || !file.startsWith(lib)) { return; }
            this.environment.hot.send({ type: 'full-reload' });
            return [];
        },
    };
}

// Cache-busting key for data fetches (czml/), local time to the second of the build,
// e.g. 2026-11-02T16:57:04. Built JS/CSS doesn't need one: Vite hashes their filenames.
function cacheKeyNow() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' +
        p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

export default defineConfig({
    // Relative URLs, so a build works wherever it's served: the site root in production,
    // or a sub-path such as http://localhost/eclipsetracks/dist/ for local testing
    base: './',
    plugins: [tailwindcss(), svelte(), cesiumCdn(), czmlData(), reloadOnLibChange()],
    define: {
        __CACHE_KEY__: JSON.stringify(cacheKeyNow()),
    },
    server: {
        watch: { ignored: ['**/czml/**', '**/eclipsescraper/**'] },
    },
});
