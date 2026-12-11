"""Low-fidelity track outlines, packed many events to a file, for the site's views of many
tracks at once (and its small track maps).

Each event's umbral track CZML (see track.py) holds its full outline: the northern limit,
then the southern limit back, as a polygon. Here each outline is simplified (each limit on
its own, so the ends of the track stay exact) to within TOLERANCE_DEG of the original,
measured on the sphere, then packed with the outlines of every other event in the same
century into one small binary file: `outlines/<century>.bin` in the czml directory, where
<century> is the century's first year (1900 for 1900-1999; floor division, so negative
years work the same way).

File format (all integers are varints: 7 bits per byte, least significant first, high bit
set on all but the last byte; signed values are zigzag encoded first: 0, -1, 1, -2, ... as
0, 1, 2, 3, ...):

    "ETO1"                      magic and format version (4 ASCII bytes)
    count                       number of outlines
    count times:
        year (signed), month, day   the event's date (its iso)
        n                           number of points
        n times: dlon, dlat (signed)    each point's longitude and latitude in hundredths
                                        of a degree, as the difference from the previous
                                        point (from 0, 0 for the first)

Longitudes are continuous along the outline: the first is within [-180, 180] and each
next one is within 180 degrees of the one before, so an outline crossing the antimeridian
goes past ±180 rather than jumping. `src/lib/outlines.js` is the site's decoder;
`decode()` here is the matching Python reference.
"""

import json
import math
import re
from collections import defaultdict

MAGIC = b"ETO1"

# How far a simplified outline may stray from the original, in degrees of arc (0.05 is
# about 5.5 km): invisible at the scales the site draws many tracks at
TOLERANCE_DEG = 0.05

# Coordinates are stored in units of 1 / SCALE degrees
SCALE = 100


def outlines_dir(czml_dir):
    return czml_dir / "outlines"


def century_of(iso):
    """The first year of the century an event (by iso date) falls in"""
    return (int(re.match(r"^(-?\d+)-", iso).group(1)) // 100) * 100


def outline_path(czml_dir, century):
    return outlines_dir(czml_dir) / ("%d.bin" % century)


# Simplification ------------------------------------------------------------------------

def _vector(lon, lat):
    lon, lat = math.radians(lon), math.radians(lat)
    return (math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat))


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _angle(a, b):
    """The angle between two unit vectors, in degrees"""
    return math.degrees(math.atan2(math.sqrt(_dot(c := _cross(a, b), c)), _dot(a, b)))


def _distance(p, a, b, normal):
    """How far point p is (in degrees of arc) from the great circle arc from a to b, whose
    plane's unit normal is `normal` (None if a and b are too close to define one): from the
    arc itself where p is beside it, and otherwise from the nearer end (not from the rest of
    the great circle, which a long, curving line can come back near)"""
    if normal is None:
        return _angle(p, a)
    if _dot(_cross(a, p), normal) < 0 or _dot(_cross(p, b), normal) < 0:
        return min(_angle(p, a), _angle(p, b))
    return abs(math.degrees(math.asin(max(-1.0, min(1.0, _dot(p, normal))))))


def simplify(points, tolerance=TOLERANCE_DEG):
    """Douglas-Peucker simplification of a line of (lon, lat) points on the sphere: the
    fewest of its points (always including both ends) such that no point dropped is more
    than `tolerance` degrees of arc from the great circle arcs between those kept. Great
    circle arcs, since that's how the site draws the edges between them."""
    if len(points) < 3:
        return list(points)
    vectors = [_vector(*p) for p in points]
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        a, b = vectors[first], vectors[last]
        n = _cross(a, b)
        length = math.sqrt(_dot(n, n))
        normal = (n[0] / length, n[1] / length, n[2] / length) if length > 1e-12 else None
        worst, worst_i = -1.0, None
        for i in range(first + 1, last):
            d = _distance(vectors[i], a, b, normal)
            if d > worst:
                worst, worst_i = d, i
        if worst_i is not None and worst > tolerance:
            keep[worst_i] = True
            stack.append((first, worst_i))
            stack.append((worst_i, last))
    return [p for p, k in zip(points, keep) if k]


def outline_from_czml(czml):
    """An event's simplified outline, as a list of (lon, lat), from its umbral track CZML
    document (a list of packets): the track polygon's northern limit then southern limit,
    each simplified on its own"""
    packet = next((p for p in czml if p.get("id", "").startswith("track_length_fill_")), None)
    if packet is None:
        raise ValueError("no track outline polygon")
    degrees = packet["polygon"]["positions"]["cartographicDegrees"]
    points = [(degrees[i], degrees[i + 1]) for i in range(0, len(degrees), 3)]
    half = len(points) // 2
    return simplify(points[:half]) + simplify(points[half:])


# Encoding ------------------------------------------------------------------------------

def _varint(n, out):
    while True:
        byte = n & 0x7F
        n >>= 7
        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return


def _signed(n, out):
    _varint((n << 1) if n >= 0 else ((-n << 1) - 1), out)


def _quantize(points):
    """Points in units of 1 / SCALE degrees, with longitudes made continuous"""
    result = []
    for lon, lat in points:
        x, y = round(lon * SCALE), round(lat * SCALE)
        if result:
            previous = result[-1][0]
            while x - previous > 180 * SCALE:
                x -= 360 * SCALE
            while x - previous < -180 * SCALE:
                x += 360 * SCALE
        result.append((x, y))
    return result


def encode(outlines):
    """Pack outlines, a list of (iso, [(lon, lat), ...]), into the file format above"""
    out = bytearray(MAGIC)
    _varint(len(outlines), out)
    for iso, points in outlines:
        year, month, day = re.match(r"^(-?\d+)-(\d+)-(\d+)$", iso).groups()
        _signed(int(year), out)
        _varint(int(month), out)
        _varint(int(day), out)
        quantized = _quantize(points)
        _varint(len(quantized), out)
        px = py = 0
        for x, y in quantized:
            _signed(x - px, out)
            _signed(y - py, out)
            px, py = x, y
    return bytes(out)


def decode(data):
    """The reverse of encode(): a list of (iso, [(lon, lat), ...])"""
    if data[:4] != MAGIC:
        raise ValueError("not an outlines file")
    position = 4

    def varint():
        nonlocal position
        n, shift = 0, 0
        while True:
            byte = data[position]
            position += 1
            n |= (byte & 0x7F) << shift
            shift += 7
            if not byte & 0x80:
                return n

    def signed():
        n = varint()
        return (n >> 1) if not n & 1 else -((n + 1) >> 1)

    outlines = []
    for _ in range(varint()):
        year, month, day = signed(), varint(), varint()
        iso = "%s%04d-%02d-%02d" % ("-" if year < 0 else "", abs(year), month, day)
        x = y = 0
        points = []
        for _ in range(varint()):
            x += signed()
            y += signed()
            points.append((x / SCALE, y / SCALE))
        outlines.append((iso, points))
    return outlines


# Files ---------------------------------------------------------------------------------

def write_outlines(czml_dir, isos, track_path):
    """Write every outline file, from the umbral track CZML (at track_path(czml_dir, iso))
    of each event in `isos` (all of them: events whose CZML hasn't been generated yet are
    left out), in the order given. Files for centuries with none of them are removed.
    Reading every event's CZML takes a moment even for thousands, so the files are always
    written whole. Returns the paths written."""
    by_century = defaultdict(list)
    for iso in isos:
        by_century[century_of(iso)].append(iso)
    directory = outlines_dir(czml_dir)
    directory.mkdir(parents=True, exist_ok=True)
    for stale in directory.glob("*.bin"):
        if int(stale.stem) not in by_century:
            stale.unlink()
    written = []
    for century, members in sorted(by_century.items()):
        outlines = []
        for iso in members:
            path = track_path(czml_dir, iso)
            if path.exists():
                outlines.append((iso, outline_from_czml(json.loads(path.read_text()))))
        target = outline_path(czml_dir, century)
        target.write_bytes(encode(outlines))
        written.append(target)
    return written
