# EclipseScraper

Scrape NASA's eclipse website to generate the EclipseTracks.org CZML and JSON files in `../czml/`.

Eclipse Predictions by Fred Espenak, NASA's GSFC: <https://eclipse.gsfc.nasa.gov/solar.html>

## Setup

Requires Python 3.10+ and [Poetry](https://python-poetry.org/) 2.x. From this directory:

```
poetry install
```

This creates a virtualenv in `.venv/` (see `poetry.toml`) with the `eclipsescraper` command and the dev dependencies.

## Run the Scraper

Scraping NASA and generating files are separate steps. Only `fetch` contacts NASA's site; everything after it runs from local copies, so CZML can be regenerated as often as the rendering logic changes. Each command can be limited to specific event dates:

```
poetry run eclipsescraper fetch [YYYY-MM-DD ...]     # download NASA pages into .cache/ (skips pages already there)
poetry run eclipsescraper elements [YYYY-MM-DD ...]  # parse cached Besselian elements into data/besselian_elements.json
poetry run eclipsescraper czml [YYYY-MM-DD ...]      # generate ../czml/ files from the cache and elements file
```

Events are listed in `../czml/events.txt` as `<iso date>,<path table url>[,bad]` (events flagged `bad` are still generated but flagged in `events.json` so the site hides them). The event date must match the date in the URL. For a new event: add it to `events.txt`, then run all three commands for its date.

* **Page cache**: `fetch` saves each page under `.cache/`, mirroring NASA's URL paths (e.g. `.cache/eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Feb06Apath.html`), and waits `--delay` seconds (default 1) before each download. Pages already cached are never re-downloaded unless you pass `fetch --refresh`. `elements` and `czml` fail with a "run `eclipsescraper fetch`" error if a page they need isn't cached.
* **Tracks** (northern/southern limits and central line) are modeled from each event's Besselian elements (`umbral_track_lines()` in `src/eclipsescraper/shadow.py`, with the same limit finding as the penumbral track's, below, for the umbral cone): they match NASA's path tables (e.g. [SE2027Feb06Apath.html](https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Feb06Apath.html)) to about 1 km, but the tables stop where the umbra starts hanging off the Earth's edge, cutting the track off straight, while the model's lines run on to sunrise and sunset. At each end the central line ends between the limits, so the track's outline (its fill) is the northern limit, the central line's end, the southern limit back, and the central line's start. (NASA labels some hybrid eclipses' limits the other way round; the model's northern limit is always the one to the left of the shadow's motion. Where a hybrid turns between annular and total, its limits meet and break off; they're joined there.) Where the model doesn't give one whole track (2044-02-28, near Antarctica, which has no southern limit in the model), the track keeps its path table's lines. The tables still give each event's type, regions and clock. The model takes a few seconds an event, run in parallel across events.
* **Besselian elements** come from the companion page, e.g. [SE2027Feb06Abeselm.html](https://eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm2001/SE2027Feb06Abeselm.html). They're parsed into `data/besselian_elements.json` (committed; one event per line).
* **Umbral shadow**: for events selected by `has_umbral_shadow()` (`src/eclipsescraper/cli.py`; currently all of them), the shadow is modeled from the Besselian elements on the WGS-84 ellipsoid (`src/eclipsescraper/shadow.py`): the umbral cone intersected with the sunlit side of the Earth, bounded by the sunrise/sunset line where it hangs off the limb. It's rendered as a polygon whose vertices move over time, for the whole time any of the umbra is on the Earth. The model reproduces NASA's tabulated limits and central line to their rounding (~0.2 km). Generating it takes about a minute per event; `czml --tracks-only` skips it, keeping existing shadow files.
* **Penumbral shadow**: for every event that has the umbral shadow (`has_penumbral_shadow()`), the same model with the penumbral cone (l1, tan f1): the region where the eclipse is at least partial, from first to last contact of the penumbra (several hours). NASA's polynomial elements are fitted over 6 hours, which can end a few minutes before the penumbra's first/last contact, so they're evaluated up to 15 minutes past their validity period while a shadow is still on the Earth there. Its interpolation tolerance is 5 km (vs 0.5 km for the umbra): at ~7000 km across, 48 vertices already put its outline within ~10 km of the true boundary. Besides the penumbra's outer edge (eclipse magnitude 0), it has polygons for the contours of every 5% of magnitude (the fraction of the Sun's diameter covered) up to where the umbra takes over, the same magnitudes as the penumbral track's lines (`penumbral_magnitudes()`), each also a cone in the Besselian model (see `Cone` in `shadow.py`). They're drawn in the umbra's black, nested, so the shading deepens toward the umbra in steps; like the track's lines, the site shows every one, or every 2nd or 4th, as the view has room for, and the alpha in the file (32) is each polygon's at the coarsest of those (every 20%), the site thinning it at finer ones so the shading stays the same. Its polygons use a 3 degree granularity (Cesium's default is 1), since moving polygons are re-tessellated every frame. The contours are generated in parallel, one process per CPU; even so, the shadow takes several minutes per event (about 20 on one core), and makes a packed file of about 0.45 MB (0.3 MB gzipped) per event: about 95 MB for all of them.
* **Penumbral track**: for the same events (`has_penumbral_track()`), lines of equal eclipse magnitude: the northern and southern limits of every 5% of magnitude, from the penumbra's outer edge (0%) up to where the umbra takes over (100% for a total eclipse, less for an annular one: `umbral_edge_magnitude()`). Each limit is where that magnitude's contour grazes the ground without passing it, found at each instant as the points of the contour moving along it rather than across it (`shadow_limits()` in `shadow.py`), then simplified to within about 1 km. Either limit of a magnitude may be missing (beyond a pole the penumbra covers) or broken into several lines. Slow like the shadows (about a minute per event on one core; its magnitudes are generated in parallel too), so `--tracks-only` keeps the existing file.

Each event gets these files in `../czml/`, one document per component so the site can load them independently:

* `<iso>.umbral_track.czml`: limits and central line, the track's outline as a polygon, a `track_properties_<iso>` packet whose `diameterRatio` property is the least and greatest Moon/Sun diameter ratio along the track (from the path table: over 1 where it's total; the site shows it as the umbra's coverage), plus the document clock, which also covers the whole time any shadow is shown (the penumbra's, where there is one).
* `<iso>.umbral_shadow.bin`: the umbral shadow as a "sampled polygon": sample times stored once, each vertex's coordinates over time, and only the samples needed to keep linear interpolation within the shadow's tolerance (0.5 km; samples interpolation already places within it are dropped: `_decimate()`). Packed into binary (version 3: `pack_sampled_polygon()`): every number is stored as its difference from a prediction (each vertex moving on as it was, corrected by how far off that was for its neighbour, which moves alike), most fitting in a byte. Coordinates are kept to 1e-4 degrees, times to the millisecond. The site decodes and expands it into CZML packets (with no clock) using `../src/lib/sampled_polygon.js`; `unpack_sampled_polygon()` and `expand_sampled_polygon()` in `shadow.py` are the matching Python reference, and must decode identically. Inside, it's version 1 of the JSON format (a single polygon), which events not regenerated since still have as `<iso>.umbral_shadow.json`; the site reads either. Only for events with a modeled shadow.
* `<iso>.penumbral_shadow.bin`: the penumbral shadow, the same way, holding version 2 of the JSON format (formerly `<iso>.penumbral_shadow.json`): a document holding several polygons (the outer edge and each magnitude contour, outermost first), each with the same fields as a version 1 file plus a name, and the event's `stepKm` (as for the penumbral track's lines). Its tolerance is 5 km, and its coordinates are kept to 1e-3 degrees (~110 m, a fiftieth of that). About 0.4 MB per event (4 MB as JSON before decimation and packing). Only for events with a modeled penumbral shadow.
* `<iso>.penumbral_track.czml`: the penumbral track's lines, as polylines styled like the umbral track's limits but in the site theme's secondary color, each with its `magnitude` (percent) and the event's `stepKm` (how far apart its 5% lines are) as properties, so the site can show as many as the view has room for. No clock. Only for events with a modeled penumbral shadow.

Plus files for all events:

* `events.json`: the site's event list, kept lean since it grows with every event (and the site loads it first): `{"regions": [...], "events": [[iso, type, [region index, ...], flag, ...], ...]}`, one event per line in `events.txt` order. Regions are named once and referred to by index; flags are `"umbral_shadow"`, `"penumbral_shadow"` and `"penumbral_track"` (load that component), `"packed_shadows"` (its shadows are packed `.bin` files, not legacy `.json`) and `"bad"` (the site hides the event). Each `czml` run updates the entries of the events it generates and keeps the others, so generating a single event leaves the index complete; events removed from `events.txt` are dropped and `bad` flags always come from `events.txt`.
* `outlines/<century>.bin` (e.g. `outlines/1900.bin` for 1900-1999): every event's track outline, simplified to within 0.05° of the full one and packed with the rest of its century's in a compact binary format (see `src/eclipsescraper/outlines.py`), for the site's views of many tracks at once and its track maps: about 150 bytes a track. Each `czml` run rewrites them all from every event's `<iso>.umbral_track.czml`.

See `poetry run eclipsescraper --help` for all options.

After regenerating data, run `npm run build` from the repository root to update the cache key so browsers fetch the new files.

## Run Tests

```
poetry run pytest
```

Tests run against saved fixtures in `tests/fixtures/` and never touch the network. They include checking the Besselian shadow model against NASA's tabulated central line and limits for 2027-02-06.
