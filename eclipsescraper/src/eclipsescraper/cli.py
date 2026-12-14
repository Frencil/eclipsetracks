"""Command line interface.

Scraping and generation are separate steps:
    fetch     download NASA pages (path tables, Besselian elements) into the page cache
    elements  parse cached Besselian elements pages into the committed elements file
    czml      generate CZML/JSON from the cache and elements file (never hits the network)
"""

import argparse
import concurrent.futures
import datetime
import json
import os
import sys
import traceback
from pathlib import Path

from .besselian import BesselianElements, beselm_url, parse_beselm_html
from .common import DEFAULT_CACHE_DIR, DEFAULT_CZML_DIR, DEFAULT_ELEMENTS_FILE, download, read_cached, read_events
from .outlines import write_outlines
from .shadow import (PENUMBRA, UMBRA, pack_sampled_polygon, penumbral_shadow_compact, penumbral_track_czml,
                     shadow_window, umbral_shadow_compact, umbral_track_lines)
from .track import EclipseTrack

# Events that get the Besselian-modeled umbral shadow
def has_umbral_shadow(iso):
    return True


# Events that get the Besselian-modeled penumbral shadow and track (its limits): every event
# that gets the umbral shadow
def has_penumbral_shadow(iso):
    return has_umbral_shadow(iso)


def has_penumbral_track(iso):
    return has_umbral_shadow(iso)


# Per-event output files in the czml directory. Each component is its own CZML document so
# the site can load them independently; the umbral track's document carries the clock.
def umbral_track_path(czml_dir, iso):
    return czml_dir / (iso + ".umbral_track.czml")


# Shadows are packed sampled polygons (see pack_sampled_polygon()) that the site expands
# into CZML. Events not regenerated since still have them as JSON (compact sampled
# polygons, version 1 or 2: legacy_shadow_path()), which the site still reads.
def umbral_shadow_path(czml_dir, iso):
    return czml_dir / (iso + ".umbral_shadow.bin")


def penumbral_shadow_path(czml_dir, iso):
    return czml_dir / (iso + ".penumbral_shadow.bin")


def legacy_shadow_path(path):
    return path.with_suffix(".json")


def penumbral_track_path(czml_dir, iso):
    return czml_dir / (iso + ".penumbral_track.czml")


# Shadow components: (events.json key, whether an event has it, its file, its generator,
# and the cone whose window it's shown for)
SHADOWS = (
    ("umbral_shadow", lambda iso: has_umbral_shadow(iso), umbral_shadow_path, umbral_shadow_compact, UMBRA),
    ("penumbral_shadow", lambda iso: has_penumbral_shadow(iso), penumbral_shadow_path, penumbral_shadow_compact,
     PENUMBRA),
)

# Flags an events.json entry can have (besides "bad"), in the order they're written.
# "packed_shadows": its shadows are packed (.bin), not legacy JSON.
INDEX_FLAGS = tuple(key for key, *_ in SHADOWS) + ("penumbral_track", "packed_shadows")


# One index of every event for the site's navigation and filtering (and which components
# each has), so the site makes one request rather than one per event. Kept lean, since it
# grows with every event and the site loads it first:
#
#     {"regions": [<region name>, ...],
#      "events": [[<iso>, <type>, [<region index>, ...], <flag>, ...], ...]}
#
# Regions are named once and referred to by index. Flags are "umbral_shadow",
# "penumbral_shadow" and "penumbral_track" (the event has that component's file to load) and
# "bad" (the site hides the event).
def events_index_path(czml_dir):
    return czml_dir / "events.json"


def load_events_index(path):
    """Existing index entries by iso, as {iso, type, regions, <shadow key>: bool, ...}
    (empty if there's no index yet). Reads the earlier format too: a list of such entries."""
    if not path.exists():
        return {}
    index = json.loads(path.read_text())
    if isinstance(index, list):
        return {e["iso"]: e for e in index}
    entries = {}
    for iso, type_, regions, *flags in index["events"]:
        # (the bad flag isn't kept: it always comes from events.txt)
        entries[iso] = {"iso": iso, "type": type_, "regions": [index["regions"][r] for r in regions],
                        **{key: key in flags for key in INDEX_FLAGS}}
    return entries


def write_events_index(path, all_events, entries):
    """Write the index for every event in events.txt (in its order), from entries by iso.

    Entries for events no longer listed are dropped, and the bad flag always comes from
    events.txt. Returns (number written, isos in events.txt with no entry yet, i.e. never
    generated).
    """
    listed, missing = [], []
    for iso, _url, flags in all_events:
        if iso not in entries:
            missing.append(iso)
            continue
        listed.append((entries[iso], "bad" in flags))
    regions = sorted({region for entry, _bad in listed for region in entry.get("regions", [])})
    rows = []
    for entry, bad in listed:
        flags = [key for key in INDEX_FLAGS if entry.get(key)] + (["bad"] if bad else [])
        rows.append(json.dumps([entry["iso"], entry["type"], [regions.index(r) for r in entry.get("regions", [])], *flags]))
    # One event per line keeps diffs readable
    path.write_text('{"regions": ' + json.dumps(regions) + ',\n"events": [\n' + ",\n".join(rows) + "\n]}\n")
    return len(rows), missing


def load_elements(path):
    return json.loads(Path(path).read_text()) if Path(path).exists() else {}


def _each(events, action):
    """Run action(iso, url) per event, reporting (not raising) errors; returns error count."""
    errors = 0
    for iso, url, _flags in events:
        try:
            action(iso, url)
        except Exception:
            errors += 1
            print("Error on ISO: " + iso, file=sys.stderr)
            traceback.print_exc()
    return errors


def cmd_fetch(args, events):
    """Download path tables and Besselian elements pages into the cache."""
    counts = {"downloaded": 0, "cached": 0}

    def fetch(iso, url):
        for page in (url, beselm_url(url)):
            hit = download(page, args.cache_dir, delay=args.delay, refresh=args.refresh)
            counts["downloaded" if hit else "cached"] += 1
            if hit:
                print("Downloaded " + page)

    errors = _each(events, fetch)
    print("%(downloaded)d pages downloaded, %(cached)d already cached" % counts)
    return errors


def cmd_elements(args, events):
    """Parse cached Besselian elements pages into the elements JSON file (merging)."""
    all_elements = load_elements(args.elements_file)

    def parse(iso, url):
        el_url = beselm_url(url)
        all_elements[iso] = {"url": el_url, **parse_beselm_html(read_cached(el_url, args.cache_dir))}
        print("Parsed Besselian elements for " + iso)

    errors = _each(events, parse)
    args.elements_file.parent.mkdir(parents=True, exist_ok=True)
    # One event per line keeps diffs readable
    lines = ["  %s: %s" % (json.dumps(iso), json.dumps(all_elements[iso])) for iso in sorted(all_elements)]
    args.elements_file.write_text("{\n" + ",\n".join(lines) + "\n}\n")
    print("Wrote %d events to %s" % (len(all_elements), args.elements_file))
    return errors


def _track_lines(elements):
    """An umbral track's modeled lines (see umbral_track_lines()), or the exception raised"""
    try:
        return umbral_track_lines(BesselianElements(elements))
    except Exception as e:
        return e


def _modeled_track_lines(events, all_elements):
    """Every event's modeled umbral track lines (or None, where it has no Besselian elements
    or its umbra misses the Earth; or the exception raised), by iso: a few seconds an event
    (a minute or two where it takes the area the umbra sweeps), so worked out in parallel"""
    isos = [iso for iso, _url, _flags in events if iso in all_elements]
    if len(isos) > 1:
        with concurrent.futures.ProcessPoolExecutor(max_workers=min(len(isos), os.cpu_count() or 1)) as pool:
            results = list(pool.map(_track_lines, [all_elements[iso] for iso in isos]))
    else:
        results = [_track_lines(all_elements[iso]) for iso in isos]
    return dict(zip(isos, results))


def cmd_czml(args, events):
    """Generate CZML/JSON for events from cached path tables and the elements file: the
    umbral track, and the penumbral track and the umbral and penumbral shadows (unless
    --tracks-only, which keeps their existing files)."""
    all_elements = load_elements(args.elements_file)
    index_file = events_index_path(args.czml_dir)
    index = load_events_index(index_file)
    modeled = _modeled_track_lines(events, all_elements)

    def generate(iso, url):
        track = EclipseTrack(datetime.date.fromisoformat(iso))
        track.loadFromCache(url, args.cache_dir)

        written = []
        windows = []  # of every shadow, for the track's clock
        flags = {}
        packed = True  # every shadow it has is packed
        for key, has_shadow, path, generate_shadow, cone in SHADOWS:
            window = None
            shadow_file = path(args.czml_dir, iso)
            legacy_file = legacy_shadow_path(shadow_file)
            if has_shadow(iso):
                if iso not in all_elements:
                    raise Exception("No Besselian elements for %s; run `eclipsescraper elements %s`" % (iso, iso))
                elements = BesselianElements(all_elements[iso])
                if args.tracks_only:
                    window = shadow_window(elements, cone)
                else:
                    compact, window = generate_shadow(iso, elements)
                    if compact is not None:
                        shadow_file.write_bytes(pack_sampled_polygon(compact))
                        written.append(shadow_file.name)
                        if legacy_file.exists():
                            legacy_file.unlink()
            for file in (shadow_file, legacy_file):
                if window is None and file.exists():
                    file.unlink()
                    print("Removed " + file.name)
            if window is not None:
                windows.append(window)
                packed = packed and shadow_file.exists()
            flags[key] = window is not None

        # The penumbral track (limits of the penumbra's magnitudes): slow like the shadows, so
        # --tracks-only keeps the existing file
        penumbral_file = penumbral_track_path(args.czml_dir, iso)
        has_track = has_penumbral_track(iso)
        if has_track and not args.tracks_only:
            if iso not in all_elements:
                raise Exception("No Besselian elements for %s; run `eclipsescraper elements %s`" % (iso, iso))
            penumbral_track = penumbral_track_czml(iso, BesselianElements(all_elements[iso]))
            has_track = penumbral_track is not None
            if has_track:
                penumbral_file.write_text(json.dumps(penumbral_track, separators=(",", ":")))
                written.append(penumbral_file.name)
        if not has_track and penumbral_file.exists():
            penumbral_file.unlink()
            print("Removed " + penumbral_file.name)
        flags["penumbral_track"] = has_track
        flags["packed_shadows"] = packed and (flags["umbral_shadow"] or flags["penumbral_shadow"])

        # The track's clock covers the shadows, since their documents have no clock
        clock = (min(w[0] for w in windows), max(w[1] for w in windows)) if windows else None
        track_file = umbral_track_path(args.czml_dir, iso)
        # Its lines are modeled (see umbral_track_lines()), or the path table's where there's no model
        lines = modeled.get(iso)
        if isinstance(lines, Exception):
            raise lines
        track_file.write_text(track.czml(extra_interval=clock, lines=lines).dumps())
        # The index entry tells the site which component documents to load
        index[iso] = {**track.json(), **flags}
        print("Wrote " + ", ".join([track_file.name] + written))

    errors = _each(events, generate)
    all_events = list(read_events(args.czml_dir / "events.txt"))
    count, missing = write_events_index(index_file, all_events, index)
    print("Wrote %s (%d events)" % (index_file.name, count))
    # The outline files hold every event, so they're rewritten whatever was generated
    written = write_outlines(args.czml_dir, [iso for iso, _url, _flags in all_events], umbral_track_path)
    print("Wrote %d outline files to %s/" % (len(written), written[0].parent.name if written else "outlines"))
    if missing:
        print("Not yet generated, so not in %s: %s" % (index_file.name, " ".join(missing)), file=sys.stderr)
    return errors


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Scrape NASA eclipse data into EclipseTracks.org CZML/JSON files. "
                    "`fetch` is the only command that contacts NASA; `elements` and `czml` work "
                    "entirely from the page cache and elements file."
    )
    parser.add_argument("--czml-dir", type=Path, default=DEFAULT_CZML_DIR,
                        help="Directory containing events.txt and receiving CZML/JSON (default: %(default)s)")
    parser.add_argument("--elements-file", type=Path, default=DEFAULT_ELEMENTS_FILE,
                        help="Parsed Besselian elements (default: %(default)s)")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR,
                        help="Downloaded NASA pages (default: %(default)s)")
    sub = parser.add_subparsers(dest="command", required=True)
    commands = {
        "fetch": (cmd_fetch, "Download NASA pages for events into the cache (skipping cached pages)"),
        "elements": (cmd_elements, "Parse cached Besselian elements pages into the elements file"),
        "czml": (cmd_czml, "Generate CZML and JSON files from the cache and elements file"),
    }
    for name, (_command, help_text) in commands.items():
        p = sub.add_parser(name, help=help_text)
        p.add_argument("isos", nargs="*", help="Only process these event dates (YYYY-MM-DD)")
        if name == "fetch":
            p.add_argument("--refresh", action="store_true", help="Re-download pages even if cached")
            p.add_argument("--delay", type=float, default=1.0,
                           help="Seconds to wait before each download (default: %(default)s)")
        if name == "czml":
            p.add_argument("--tracks-only", action="store_true",
                           help="Skip (slow) shadow and penumbral track generation, keeping existing files")
    args = parser.parse_args(argv)

    events = [e for e in read_events(args.czml_dir / "events.txt") if not args.isos or e[0] in args.isos]
    return 1 if commands[args.command][0](args, events) else 0
