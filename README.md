# EclipseTracks.org

This repository is the source code for [EclipseTracks.org](https://eclipsetracks.org) - Interactive solar eclipse track modeling with [CesiumJS](https://cesium.com/platform/cesiumjs/).

![Total Solar Eclipse on August 21, 2017](https://i.imgur.com/uIQSDPK.jpg)

## Composition

EclipseTracks.org is an entirely static, client-side application: a [Svelte](https://svelte.dev/) UI over a [CesiumJS](https://cesium.com/platform/cesiumjs/) globe, built with [Vite](https://vite.dev/), plus pre-generated data files.

* `index.html` - page shell (Vite's entry point)
* `src/` - application source
  * `App.svelte`, `components/` - the UI (left column: now showing, past and future eclipses)
  * `lib/globe.js` - owns the Cesium viewer and everything loaded into it; the UI drives it, and Cesium objects are never put in Svelte state
  * `lib/eclipses.svelte.js` - the event index and the selected event
  * `lib/url_state.js` - the selected event in `?show=<iso>`, camera/clock state compressed into the URL hash
  * `lib/sampled_polygon.js` - expands compact umbral shadow files into CZML
  * `styles/` - application styles and icon font
* `public/` - files served as-is (`favicon.ico`, `bootstrap.min.css`)
* `czml/` - generated files per eclipse, each component loaded independently by the site: `<iso>.umbral_track.czml` (limits, central line, and the clock), `<iso>.umbral_shadow.json` (where modeled; a compact format expanded into CZML by `src/lib/sampled_polygon.js`), plus a single `events.json` index (navigation metadata for every event, including which components exist) so the page makes one request to build its event list. `czml/.htaccess` serves these as gzipped JSON. `czml/events.txt` lists the events; it's the scraper's input and isn't read by the site. Not part of the build: the dev server serves it from here, and deploys link it into each release
* `eclipsescraper/` - Python tool that generates the contents of `czml/` from [NASA eclipse data](https://eclipse.gsfc.nasa.gov/solar.html). Not part of the website; see [eclipsescraper/README.md](eclipsescraper/README.md).
* `deploy/deploy.sh` - production deploy script (see below)

[CesiumJS](https://github.com/CesiumGS/cesium) is too large to bundle, so it is loaded from Cesium's CDN as the global `Cesium`. Its version is pinned in `package.json` and stamped into the CDN URLs in `index.html` by Vite (see `vite.config.js`).

## Development

Requires Node 22.12+ and npm.

```
$ npm install
```

* `npm run dev` - dev server with hot reloading at <http://localhost:5173/>
* `npm run build` - production build into `dist/` (not committed). Fails if Cesium's CDN doesn't have the installed Cesium version. Each build stamps a fresh cache-busting key into data (`czml/`) requests; built JS and CSS have content-hashed filenames
* `npm run preview` - serve the production build (and `czml/`) at <http://localhost:4173/>
* `npm run build:local` - production build into `dist/` with a `czml` symlink, so another web server (e.g. Apache) can serve `dist/` as the whole site. Builds use relative URLs, so this works at any path, such as <http://localhost/eclipsetracks/dist/>

The repository root is source, not a servable site: `index.html` there is Vite's template (with an unfilled Cesium placeholder and a `/src/main.js` entry only Vite can serve), so pointing a web server at the repo root shows a blank page. Serve a build instead.

To upgrade Cesium: `npm install cesium@latest`, then `npm run build`.

## Deploying

Production builds on the server, from `master`. Each deploy builds into a new release directory while the previous one keeps serving, then switches the live site over in a single atomic step. Built files are not committed.

Server layout (any base directory; the examples use `~/eclipsetracks`):

```
~/eclipsetracks/
  deploy        copy of deploy/launcher.sh: the command you run
  src/          clone of this repo; builds run here, never served
  releases/     one directory per deploy: build output plus czml/ (hard-linked, no extra disk)
  current       symlink to the live release; the web server's document root
```

To deploy: `~/eclipsetracks/deploy`. It updates `src/` to `origin/master`, then runs `deploy/deploy.sh` from it, which runs `npm ci` and the build into `releases/<time>-<sha>`, links in `czml/`, carries the live release's built assets forward (so pages opened just before a deploy can still load theirs), checks the result, and only then repoints `current`. Any failure leaves the live release as it was. It keeps the 5 newest releases.

* `~/eclipsetracks/deploy rollback` - switch back to the release before the live one
* `ECLIPSETRACKS_BRANCH=<branch> ~/eclipsetracks/deploy` - deploy another branch, e.g. to try one out before merging

Deploys correct themselves: the launcher always runs the newest `deploy.sh`, so a fix to it (even for a version that no longer runs at all) takes effect in the deploy that ships it. `deploy.sh` can also be run directly from `src/`; it then restarts itself if its update of `src/` changed it. The launcher is installed once and isn't updated by deploys, so it's kept minimal; re-copy it if `deploy/launcher.sh` ever changes.

First-time setup:

1. Install Node 22.12+ with npm for your user (no root needed) with [nvm](https://github.com/nvm-sh/nvm): run its install script, then `nvm install 22`. The deploy script loads nvm itself, since non-interactive ssh sessions don't read shell profiles, and checks for npm and the Node version before doing anything.
2. `git clone https://github.com/Frencil/eclipsetracks.git ~/eclipsetracks/src`
3. `cp ~/eclipsetracks/src/deploy/launcher.sh ~/eclipsetracks/deploy`
4. `~/eclipsetracks/deploy`
5. Point the site's document root at `~/eclipsetracks/current` (the web server must follow symlinks). If the document root path is fixed by the host, replace that directory with a symlink to `~/eclipsetracks/current`.

Only build output and `czml/` are ever served, so the repository itself (`.git/`, `eclipsescraper/`, `node_modules/`) is not web-accessible.

## License

[Apache 2.0](LICENSE)
