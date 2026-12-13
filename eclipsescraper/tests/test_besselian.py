import datetime
import json
import math
import unittest

from eclipsescraper import BesselianElements, EclipseTrack, beselm_url, parse_beselm_html
from eclipsescraper.shadow import (
    PENUMBRA, UMBRA, WGS84_A, Cone, ShadowSnapshot, _margin, axis_point, central_interval, shadow_boundary,
    shadow_interval, shadow_limits, shadow_outline, adaptive_samples, expand_sampled_polygon,
    pack_sampled_polygon, unpack_sampled_polygon, _decimate,
    penumbral_area_magnitudes, penumbral_shadow_compact, penumbral_track_czml, shadow_window, umbral_edge_magnitude,
    umbral_shadow_compact, umbral_track_lines, umbra_contacts,
)
from eclipsescraper.common import DEFAULT_ELEMENTS_FILE

from .test_eclipsescraper import read_fixture


def km(a, b):
    """Great-circle distance in km (spherical; fine for sub-km comparisons)."""
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(h))


def km_to_outline(p, outline):
    """Approximate distance in km from point p to a closed outline of (lon, lat) vertices."""
    k = math.cos(math.radians(p[1]))

    def xy(q):
        return (((q[0] - p[0] + 540) % 360 - 180) * k * 111.195, (q[1] - p[1]) * 111.195)

    best = float("inf")
    for i in range(len(outline)):
        (ax, ay), (bx, by) = xy(outline[i]), xy(outline[(i + 1) % len(outline)])
        vx, vy = bx - ax, by - ay
        t = max(0.0, min(1.0, -(ax * vx + ay * vy) / ((vx * vx + vy * vy) or 1)))
        best = min(best, math.hypot(ax + t * vx, ay + t * vy))
    return best


class BesselianTestCase(unittest.TestCase):

    def test_beselm_url(self):
        self.assertEqual(
            beselm_url('http://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Feb06Apath.html'),
            'https://eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm2001/SE2027Feb06Abeselm.html')
        self.assertEqual(
            beselm_url('https://eclipse.gsfc.nasa.gov/SEpath/SEpath1951/SE1986Oct03Hpath.html'),
            'https://eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm1951/SE1986Oct03Hbeselm.html')
        with self.assertRaises(ValueError):
            beselm_url('https://example.com/foo.html')

    def test_parse_20270206(self):
        data = parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html'))
        self.assertEqual(data['t0'], '2027-02-06T16:00:00.0Z')
        self.assertEqual(data['valid_hours'], [-3.0, 3.0])
        self.assertEqual(data['delta_t'], 71.6)
        self.assertEqual(data['greatest_eclipse_ut'][:19], '2027-02-06T15:59:35')
        self.assertEqual((data['gamma'], data['magnitude']), (-0.2952, 0.9281))
        self.assertEqual((data['tan_f1'], data['tan_f2']), (0.0047426, 0.004719))
        self.assertEqual(data['coefficients'], {
            'x': [0.111743, 0.4664823, -0.0000325, -0.0000032],
            'y': [-0.273277, 0.2031840, 0.0001025, -0.0000025],
            'd': [-15.54794, 0.012383, 0.000004],
            'l1': [0.571927, -0.0000653, -0.0000101],
            'l2': [0.025661, -0.0000650, -0.0000100],
            'mu': [56.49306, 15.000512],
        })
        json.dumps(data)  # must be serializable

    # NASA prints the event date beside t0, but t0 = 00:00 TDT is really the next day here
    def test_parse_t0_next_day(self):
        data = parse_beselm_html(read_fixture('SE2052Sep22Abeselm.html'))
        self.assertEqual(data['greatest_eclipse_ut'][:16], '2052-09-22T23:37')
        self.assertEqual(data['t0'], '2052-09-23T00:00:00.0Z')
        self.assertEqual(data['valid_hours'], [-3.0, 3.0])

    def test_time_conversion(self):
        el = BesselianElements(parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html')))
        utc = datetime.datetime(2027, 2, 6, 15, 58, 48, 400000, tzinfo=datetime.timezone.utc)
        self.assertAlmostEqual(el.t(utc), 0.0, places=9)  # 15:58:48.4 UT + 71.6 s = t0
        self.assertEqual(el.utc(el.t(utc)), utc)


def ecef_km(lon, lat):
    """WGS-84 geodetic (degrees) to ECEF km."""
    b2 = (1 - 1 / 298.257223563) ** 2
    lo, la = math.radians(lon), math.radians(lat)
    n = WGS84_A / 1000 / math.sqrt(1 - (1 - b2) * math.sin(la) ** 2)
    return (n * math.cos(la) * math.cos(lo), n * math.cos(la) * math.sin(lo), n * b2 * math.sin(la))


def km_to_polygon(p, polygon):
    """Distance in km from ECEF km point p to a closed polygon of ECEF km points."""
    best = float("inf")
    for i in range(len(polygon)):
        a, b = polygon[i], polygon[(i + 1) % len(polygon)]
        ab = [b[k] - a[k] for k in range(3)]
        ab2 = sum(x * x for x in ab)
        t = 0.0 if ab2 == 0 else max(0.0, min(1.0, sum(ab[k] * (p[k] - a[k]) for k in range(3)) / ab2))
        best = min(best, math.dist(p, [a[k] + t * ab[k] for k in range(3)]))
    return best


def boundary_km(elements, utc):
    """Dense shadow boundary as ECEF km points."""
    return [[c * WGS84_A / 1000 for c in p] for p in shadow_boundary(elements, utc)[0]]


def total_turning_degrees(points):
    total = 0.0
    n = len(points)
    for i in range(n):
        a = [points[i][k] - points[i - 1][k] for k in range(3)]
        b = [points[(i + 1) % n][k] - points[i][k] for k in range(3)]
        na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(x * x for x in b))
        if na and nb:
            total += math.acos(max(-1.0, min(1.0, sum(a[k] * b[k] for k in range(3)) / (na * nb))))
    return math.degrees(total)


class ShadowModelTestCase(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.elements = BesselianElements(parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html')))
        cls.track = EclipseTrack(datetime.date(2027, 2, 6))
        cls.html = read_fixture('SE2027Feb06Apath.html')
        cls.track.loadFromRawHTML(cls.html)
        cls.shadow = shadow_interval(cls.elements)
        # Coarse tolerance keeps this fast; structure is what's tested here
        cls.compact, cls.packets_interval = umbral_shadow_compact(
            '2027-02-06', cls.elements, n_vertices=12, tolerance_km=50)
        cls.packets = expand_sampled_polygon(json.loads(json.dumps(cls.compact)))

    def offsets(self, seconds):
        """Times the given offsets after first contact and before last contact."""
        start, end = self.shadow
        return [t for s in seconds
                for t in (start + datetime.timedelta(seconds=s), end - datetime.timedelta(seconds=s))]

    # The model must reproduce NASA's tabulated central line and limits (rounded to 0.1')
    def test_matches_nasa_path_table(self):
        datetimes = self.track.datetimes()
        for t in range(0, len(datetimes), 5):
            dt = datetimes[t]
            self.assertLess(km(axis_point(self.elements, dt), self.track.position['central'][t]), 0.25)
            boundary = boundary_km(self.elements, dt)
            for limit in ('north', 'south'):
                self.assertLess(km_to_polygon(ecef_km(*self.track.position[limit][t]), boundary), 0.25,
                                '%s limit at %s' % (limit, dt))

    # Rows with only one limit (dropped from the track) are when the shadow hangs off the limb
    def test_matches_nasa_partial_rows(self):
        rows = [r.split() for r in self.html.splitlines() if r.startswith(' 14:08 ') or r.startswith(' 17:52 ')]
        self.assertEqual(len(rows), 2)
        for row in rows:
            row = self.track.preparseHyphens(row)
            utc = datetime.datetime.combine(self.track.date, datetime.time(int(row[0][:2]), int(row[0][3:])),
                                            tzinfo=datetime.timezone.utc)
            points = [(self.track.NorthLimitLon(row), self.track.NorthLimitLat(row)),
                      (self.track.SouthLimitLon(row), self.track.SouthLimitLat(row))]
            points = [p for p in points if None not in p]
            self.assertEqual(len(points), 1)
            self.assertLess(km_to_polygon(ecef_km(*points[0]), boundary_km(self.elements, utc)), 0.25)

    # NASA's sunrise/sunset points of the limits are on the shadow's boundary at some instant
    def test_matches_nasa_sunrise_sunset_limits(self):
        boundaries = [boundary_km(self.elements, t) for t in self.offsets(range(0, 600, 5))
                      if shadow_boundary(self.elements, t) is not None]
        for limit in ('north', 'south'):
            for point in self.track.limits[limit]:
                p = ecef_km(*point)
                self.assertLess(min(km_to_polygon(p, b) for b in boundaries), 0.5, '%s limit %s' % (limit, point))

    def test_intervals(self):
        start, end = central_interval(self.elements)
        one_second = datetime.timedelta(seconds=1)
        self.assertIsNotNone(axis_point(self.elements, start + one_second))
        self.assertIsNone(axis_point(self.elements, start - one_second))
        self.assertIsNotNone(axis_point(self.elements, end - one_second))
        self.assertIsNone(axis_point(self.elements, end + one_second))
        # First/last contact of the axis are NASA's sunrise/sunset "Limits" on the central line.
        # The grazing point moves extremely fast near contact (~4 km within 1 ms), so compare
        # 1 ms inside the interval (the resolution of central_interval) with a loose tolerance.
        one_ms = datetime.timedelta(milliseconds=1)
        self.assertLess(km(axis_point(self.elements, start + one_ms), self.track.limits['central'][0]), 5)
        self.assertLess(km(axis_point(self.elements, end - one_ms), self.track.limits['central'][1]), 5)
        # The umbra touches the Earth for a few minutes before/after its axis does
        shadow_start, shadow_end = self.shadow
        self.assertTrue(datetime.timedelta(minutes=2) < start - shadow_start < datetime.timedelta(minutes=5))
        self.assertTrue(datetime.timedelta(minutes=2) < shadow_end - end < datetime.timedelta(minutes=5))
        self.assertIsNone(shadow_boundary(self.elements, shadow_start - one_second))
        self.assertIsNotNone(shadow_boundary(self.elements, shadow_start + one_second))
        self.assertIsNone(shadow_boundary(self.elements, shadow_end + one_second))

    # The boundary is a simple convex loop, also when it's a sliver along the sunrise line
    def test_boundary_is_simple(self):
        for t in self.offsets([0.1, 1, 20, 60, 300, 3600]):
            self.assertLess(total_turning_degrees(boundary_km(self.elements, t)), 400, t)

    # 48 vertices follow the true boundary over the shadow's whole lifetime: within a few km
    # while it's a long teardrop hanging off the limb, much closer otherwise
    def test_outline_follows_boundary(self):
        for t in self.offsets([0.1, 1, 5, 20, 60, 120, 300, 420, 3600]):
            polygon = [ecef_km(*v) for v in shadow_outline(self.elements, t, 48)]
            boundary = boundary_km(self.elements, t)
            worst = max(km_to_polygon(p, polygon) for p in boundary[::max(1, len(boundary) // 200)])
            self.assertLess(worst, 4.0, t)

    # Vertices move continuously (no jitter along the boundary between nearby instants)
    def test_outline_is_continuous(self):
        for t in self.offsets([1, 20, 300, 3600]):
            a = shadow_outline(self.elements, t, 48)
            b = shadow_outline(self.elements, t + datetime.timedelta(milliseconds=10), 48)
            self.assertLess(max(math.dist(ecef_km(*p), ecef_km(*q)) for p, q in zip(a, b)), 1.0, t)

    def test_shadow_packets(self):
        self.assertTrue(self.shadow[0] < self.packets_interval[0] < self.packets_interval[1] < self.shadow[1])
        document, vertices, polygon = self.packets[0], self.packets[1:-1], self.packets[-1]
        self.assertEqual(document, {'id': 'document', 'version': '1.1',
                                    'name': 'EclipseTracks.org 2027-02-06 umbral shadow'})
        self.assertEqual(len(vertices), 12)
        self.assertEqual(vertices[0]['id'], 'umbral_shadow_vertex_00_2027-02-06')
        self.assertEqual(polygon['id'], 'umbral_shadow_2027-02-06')
        self.assertEqual(polygon['polygon']['positions']['references'],
                         [v['id'] + '#position' for v in vertices])
        self.assertEqual(polygon['polygon']['material']['solidColor']['color']['rgba'], [0, 0, 0, 160])
        # Clamped to terrain (no height), at Cesium's default granularity
        self.assertNotIn('height', polygon['polygon'])
        self.assertNotIn('granularity', polygon['polygon'])
        samples = vertices[0]['position']['cartographicDegrees']
        times = samples[0::4]
        self.assertEqual(times[0], 0)
        self.assertEqual(times, sorted(set(times)))
        self.assertTrue(all(-180 <= lon <= 180 for lon in samples[1::4]))
        self.assertTrue(all(-90 <= lat <= 90 for lat in samples[2::4]))

    # The compact form expands to the model's samples: times to the millisecond and
    # coordinates to 1e-4 degrees
    def test_compact_is_lossless(self):
        start, end = self.packets_interval
        expected = _decimate(adaptive_samples(self.elements, start, end, 12, tolerance_km=50), 50)
        for vertex_index in (0, 5):
            samples = self.packets[1 + vertex_index]['position']['cartographicDegrees']
            self.assertEqual(len(samples), 4 * len(expected))
            for k, (t, outline) in enumerate(expected):
                self.assertAlmostEqual(samples[4 * k], (t - start).total_seconds(), delta=0.0005 + 1e-9)
                self.assertAlmostEqual(samples[4 * k + 1], outline[vertex_index][0], delta=0.5e-4 + 1e-9)
                self.assertAlmostEqual(samples[4 * k + 2], outline[vertex_index][1], delta=0.5e-4 + 1e-9)

    # The expanded packets are valid CZML (as czml3 understands it)
    def test_expanded_is_czml(self):
        from czml3 import Document, Packet
        doc = json.loads(Document(packets=[Packet(**p) for p in self.packets]).dumps())
        self.assertEqual(len(doc), len(self.packets))

    # The track's document clock is extended to cover the whole shadow, which lives in its
    # own document with no clock
    def test_clock_covers_shadow(self):
        self.assertEqual(shadow_window(self.elements), self.packets_interval)
        doc = json.loads(self.track.czml(extra_interval=self.packets_interval).dumps())
        self.assertEqual(doc[0]['clock']['interval'], '2027-02-06T14:03:53Z/2027-02-06T17:55:25Z')
        self.assertFalse(any(p['id'].startswith('umbral_shadow') for p in doc))

    def test_compact_rejects_unknown_format(self):
        with self.assertRaises(ValueError):
            expand_sampled_polygon({**self.compact, 'version': 4})
        with self.assertRaises(ValueError):
            unpack_sampled_polygon(b'ETSP\x04' + pack_sampled_polygon(self.compact)[5:])

    # Packed (version 3), a version 1 polygon expands exactly as it did
    def test_packed_expands_the_same(self):
        packed = pack_sampled_polygon(self.compact)
        self.assertEqual(packed[:5], b'ETSP\x03')
        self.assertEqual(expand_sampled_polygon(packed), self.packets)
        self.assertLess(len(packed), len(json.dumps(self.compact, separators=(',', ':'))) / 2)

    # Only samples that interpolation can't stand in for are kept: mid-track, steps much
    # longer than the 60 second grid
    def test_samples_are_decimated(self):
        start, end = self.packets_interval
        times = self.compact['times']
        self.assertLess(len(times), len(adaptive_samples(self.elements, start, end, 12, tolerance_km=50)) / 2)
        self.assertTrue(any(t > 600 * 1000 for t in times))


class PenumbralShadowTestCase(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.elements = BesselianElements(parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html')))
        # Coarse, as for the umbra, and every 25% rather than 5%: structure is what's tested here
        cls.compact, cls.interval = penumbral_shadow_compact(
            '2027-02-06', cls.elements, step=25, n_vertices=12, tolerance_km=200)
        cls.packets = expand_sampled_polygon(json.loads(json.dumps(cls.compact)))

    # The penumbra is on the Earth from before the umbra arrives until after it leaves, and
    # here a little beyond the elements' validity period, which the interval extends past
    def test_interval(self):
        umbra = shadow_window(self.elements)
        start, end = self.interval
        self.assertTrue(start < umbra[0] - datetime.timedelta(hours=1))
        self.assertTrue(end > umbra[1] + datetime.timedelta(hours=1))
        valid_start, valid_end = self.elements.valid_utc()
        self.assertTrue(start < valid_start and end > valid_end)
        one_second = datetime.timedelta(seconds=1)
        p_start, p_end = shadow_interval(self.elements, cone=PENUMBRA)
        self.assertIsNone(shadow_boundary(self.elements, p_start - one_second, cone=PENUMBRA))
        self.assertIsNotNone(shadow_boundary(self.elements, p_start + one_second, cone=PENUMBRA))
        self.assertIsNotNone(shadow_boundary(self.elements, p_end - one_second, cone=PENUMBRA))
        self.assertIsNone(shadow_boundary(self.elements, p_end + one_second, cone=PENUMBRA))

    # Much larger than the umbra and containing it: the umbra's axis point is inside
    def test_contains_umbra(self):
        t = self.elements.greatest_eclipse_ut
        penumbra = [ecef_km(*p) for p in shadow_outline(self.elements, t, 48, cone=PENUMBRA)]
        umbra = [ecef_km(*p) for p in shadow_outline(self.elements, t, 48)]
        center = ecef_km(*axis_point(self.elements, t))
        self.assertGreater(min(math.dist(center, p) for p in penumbra), 3000)
        self.assertLess(max(math.dist(center, p) for p in umbra), 200)

    # The magnitude contours are nested inside the penumbra, around the umbra
    def test_contours_are_nested(self):
        t = self.elements.greatest_eclipse_ut
        center = ecef_km(*axis_point(self.elements, t))
        radii = []
        for m in (0.0, 0.25, 0.5, 0.75):
            outline = [ecef_km(*p) for p in shadow_outline(self.elements, t, 48, cone=Cone(m))]
            radii.append((min(math.dist(center, p) for p in outline), max(math.dist(center, p) for p in outline)))
        for outer, inner in zip(radii, radii[1:]):
            self.assertLess(inner[1], outer[0])
        self.assertGreater(radii[-1][0], 200)  # still well outside the umbra

    # Magnitude 1 is the umbra itself
    def test_magnitude_one_is_umbra(self):
        t = self.elements.greatest_eclipse_ut
        umbra = [ecef_km(*p) for p in shadow_outline(self.elements, t, 48)]
        for p in shadow_outline(self.elements, t, 48, cone=Cone(1.0)):
            self.assertLess(km_to_polygon(ecef_km(*p), umbra), 0.5)

    # Packed (version 3), a version 2 document expands exactly as it did, its coordinates
    # to 1e-3 degrees
    def test_packed_expands_the_same(self):
        self.assertTrue(all(p['coord_scale'] == 1000 for p in self.compact['polygons']))
        packed = pack_sampled_polygon(self.compact)
        self.assertEqual(expand_sampled_polygon(packed), self.packets)
        self.assertEqual(unpack_sampled_polygon(packed), self.compact)

    def test_shadow_packets(self):
        self.assertEqual(self.compact['version'], 2)
        # How far apart the polygons are, as for the penumbral track's lines
        self.assertAlmostEqual(self.compact['stepKm'], 953, delta=1)
        self.assertEqual(self.packets[0], {'id': 'document', 'version': '1.1',
                                           'name': 'EclipseTracks.org 2027-02-06 penumbral shadow'})
        polygons = [p for p in self.packets if 'polygon' in p]
        self.assertEqual([p['id'] for p in polygons], [
            'penumbral_shadow_2027-02-06', 'penumbral_shadow_m25_2027-02-06',
            'penumbral_shadow_m50_2027-02-06', 'penumbral_shadow_m75_2027-02-06'])
        self.assertEqual([p['name'] for p in polygons], [
            'Partial eclipse', 'Eclipse magnitude 25%', 'Eclipse magnitude 50%', 'Eclipse magnitude 75%'])
        self.assertEqual(len(self.packets), 1 + 4 * 13)
        for k, polygon in enumerate(polygons):
            vertices = self.packets[1 + 13 * k:13 + 13 * k]
            kind = polygon['id'][:-len('_2027-02-06')]
            self.assertEqual(vertices[0]['id'], kind + '_vertex_00_2027-02-06')
            self.assertEqual(polygon['polygon']['positions']['references'],
                             [v['id'] + '#position' for v in vertices])
            self.assertEqual(polygon['polygon']['material']['solidColor']['color']['rgba'], [0, 0, 0, 32])
            self.assertNotIn('height', polygon['polygon'])
            self.assertAlmostEqual(polygon['polygon']['granularity'], math.radians(3))
            self.assertTrue(all(v['availability'] == polygon['availability'] for v in vertices))
        # Inner contours are on the Earth for less time, within the outer edge's window
        intervals = [p['availability'].split('/') for p in polygons]
        for outer, inner in zip(intervals, intervals[1:]):
            self.assertTrue(outer[0] < inner[0] and inner[1] < outer[1])
        self.assertEqual(intervals[0], ['%sZ' % self.interval[0].strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3],
                                        '%sZ' % self.interval[1].strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]])

    # The expanded packets are valid CZML (as czml3 understands it)
    def test_expanded_is_czml(self):
        from czml3 import Document, Packet
        doc = json.loads(Document(packets=[Packet(**p) for p in self.packets]).dumps())
        self.assertEqual(len(doc), len(self.packets))


def unit(lon, lat):
    lon, lat = math.radians(lon), math.radians(lat)
    return (math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat))


class PenumbralTrackTestCase(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.elements = BesselianElements(parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html')))
        cls.limits = shadow_limits(cls.elements, PENUMBRA, step_seconds=300, max_gap_km=500)

    # 2027-02-06's partial eclipse has both limits, each one unbroken line: the northern from
    # the eastern Pacific to off northwest Africa, the southern over Antarctica to South Africa
    def test_limits(self):
        north, south = self.limits['north'], self.limits['south']
        self.assertEqual((len(north), len(south)), (1, 1))
        self.assertTrue(min(lat for _lon, lat in north[0]) > -15)
        self.assertTrue(max(lat for _lon, lat in north[0]) > 30)
        self.assertTrue(min(lat for _lon, lat in south[0]) < -80)
        self.assertTrue(max(lat for _lon, lat in south[0]) < -30)

    # A limit point is where the penumbra's edge grazes the ground: over the whole eclipse,
    # the point comes to the edge (to within a few km, on this coarse time grid) but is never
    # inside the shadow
    def test_limit_points_graze(self):
        start, end = shadow_window(self.elements, PENUMBRA)
        snaps = []
        t = start
        while t <= end:
            snaps.append(ShadowSnapshot(self.elements, t, PENUMBRA))
            t += datetime.timedelta(seconds=30)
        e2 = 1 - (1 - 1 / 298.257223563) ** 2
        for line in self.limits['north'] + self.limits['south']:
            for lon, lat in line[::max(1, len(line) // 5)]:
                lo, la = math.radians(lon), math.radians(lat)
                n = 1 / math.sqrt(1 - e2 * math.sin(la) ** 2)
                p = (n * math.cos(la) * math.cos(lo), n * math.cos(la) * math.sin(lo), n * (1 - e2) * math.sin(la))
                closest = min(_margin(s, p) for s in snaps if sum(a * b for a, b in zip(p, s.zhat)) > 0)
                self.assertAlmostEqual(closest * WGS84_A / 1000, 0, delta=5)

    # An annular eclipse's annulus leaves the Sun's edge showing, so its umbra takes over
    # below magnitude 100%: here at about 91%
    # The site's innermost band at each level (every 5%, 10% or 20%) starts at that level's
    # innermost line
    def test_area_magnitudes(self):
        self.assertEqual(penumbral_area_magnitudes(list(range(0, 100, 5))), [80, 90, 95])
        self.assertEqual(penumbral_area_magnitudes(list(range(0, 95, 5))), [80, 90])

    def test_umbral_edge_magnitude(self):
        self.assertAlmostEqual(umbral_edge_magnitude(self.elements), 0.914, places=3)

    # One line per side for every 5% up to the umbra's edge (coarsely, with 25% steps, to
    # keep the test quick), each with its magnitude and the event's step between lines
    def test_czml(self):
        packets = self.czml()
        self.assertEqual(packets[0]['id'], 'document')
        self.assertNotIn('clock', packets[0])
        self.assertEqual([p['id'] for p in packets[1:]],
                         ['penumbral_track_m%02d_%s_line_2027-02-06' % (m, side)
                          for m in (0, 25, 50, 75) for side in ('north', 'south')])
        self.assertEqual([p['properties']['magnitude'] for p in packets[1:]], [0, 0, 25, 25, 50, 50, 75, 75])
        # 25% of the penumbra's radius on the fundamental plane, about 0.6 equatorial radii
        self.assertAlmostEqual(packets[1]['properties']['stepKm'], 953, delta=5)
        self.assertEqual(packets[1]['polyline']['material']['solidColor']['color']['rgba'], [110, 70, 150, 255])

    # No spurs: a line never turns back on itself (see _despur)
    def test_no_spurs(self):
        for p in self.czml()[1:]:
            d = p['polyline']['positions']['cartographicDegrees']
            v = [unit(d[i], d[i + 1]) for i in range(0, len(d), 3)]
            for i in range(1, len(v) - 1):
                a = [v[i][k] - v[i - 1][k] for k in range(3)]
                b = [v[i + 1][k] - v[i][k] for k in range(3)]
                cos = sum(x * y for x, y in zip(a, b)) / math.sqrt(sum(x * x for x in a) * sum(x * x for x in b))
                self.assertGreater(cos, -0.5, p['id'])

    _czml = None

    @classmethod
    def czml(cls):
        if cls._czml is None:
            cls._czml = penumbral_track_czml('2027-02-06', cls.elements, step=25)
        return cls._czml


def km_to_line(p, line):
    """Distance in km (spherical) from point p to an open line of (lon, lat) vertices, joined
    by great circle arcs (as the site draws them: simplified lines' can be thousands of km)"""
    from eclipsescraper.outlines import _cross, _distance, _dot, _vector

    def to_arc(a, b):
        a, b = _vector(*a), _vector(*b)
        n = _cross(a, b)
        length = math.sqrt(_dot(n, n))
        return _distance(_vector(*p), a, b, tuple(x / length for x in n) if length > 1e-12 else None)
    return min(to_arc(a, b) for a, b in zip(line, line[1:])) * math.pi / 180 * 6371.0


class UmbralTrackLinesTestCase(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.elements = BesselianElements(parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html')))
        cls.lines = umbral_track_lines(cls.elements)
        cls.track = EclipseTrack(datetime.date(2027, 2, 6))
        cls.track.loadFromRawHTML(read_fixture('SE2027Feb06Apath.html'))

    # The modeled lines follow NASA's path table's (to within their simplification, ~1 km)
    def test_matches_nasa_path_table(self):
        for side in ('north', 'central', 'south'):
            for point in self.track.position[side][::5]:
                self.assertLess(km_to_line(point[:2], self.lines[side]), 2, '%s at %s' % (side, point))

    # ...and run on past the path table's ends: here hundreds of km at either end
    def test_runs_past_path_table(self):
        for side in ('north', 'central', 'south'):
            table = self.track.position[side]
            self.assertGreater(km(self.lines[side][0], table[0][:2]), 300, side)
            self.assertGreater(km(self.lines[side][-1], table[-1][:2]), 300, side)

    # The two sides meet at their ends, where the umbra first and last touches the Earth, and
    # the central line's ends are between them
    def test_ends_meet(self):
        north, central, south = (self.lines[side] for side in ('north', 'central', 'south'))
        self.assertEqual(north[0], south[0])
        self.assertEqual(north[-1], south[-1])
        for i in (0, -1):
            self.assertLess(km(central[i], north[i]), 200)

    # Everywhere the umbra touches is in the track, its ends included, where the umbra hangs
    # off the Earth's edge along the sunrise or sunset line (to within the lines'
    # simplification, ~1 km)
    def test_contains_umbra(self):
        assert_contains_umbra(self, self.elements, self.lines)

    # A total eclipse's umbra is past its cone's apex at the Earth, which once swapped its
    # limits: 2024-04-08's track runs northeast, so its northern limit is the northwestern one
    def test_umbra_contacts(self):
        # Totality on 2024-04-08's central line lasts longest (4m28s, per NASA) near greatest
        # eclipse, from when the umbra reaches the point until it leaves, about as long before
        # the shadow's centred on it as after
        elements = BesselianElements(json.loads(DEFAULT_ELEMENTS_FILE.read_text())['2024-04-08'])
        t = datetime.datetime(2024, 4, 8, 18, 17, 20, tzinfo=datetime.timezone.utc)
        enter, leave = umbra_contacts(elements, t, ShadowSnapshot(elements, t).axis_point())
        self.assertAlmostEqual((leave - enter).total_seconds(), 268, delta=2)
        self.assertAlmostEqual((t - enter).total_seconds(), (leave - t).total_seconds(), delta=2)

    def test_total_eclipse_sides(self):
        elements = json.loads(DEFAULT_ELEMENTS_FILE.read_text())['2024-04-08']
        lines = umbral_track_lines(BesselianElements(elements))
        middle = lines['central'][len(lines['central']) // 2]
        north, south = (min(lines[side], key=lambda p: km(p, middle)) for side in ('north', 'south'))
        self.assertGreater(north[1], south[1])

    # 2044-02-28's umbra runs along the sunset line near Antarctica, so it has no southern
    # limit, and its track is bounded by where it meets that line instead: still everywhere
    # it touches
    def test_no_southern_limit(self):
        elements = BesselianElements(json.loads(DEFAULT_ELEMENTS_FILE.read_text())['2044-02-28'])
        self.assertEqual(shadow_limits(elements, UMBRA)['south'], [])
        assert_contains_umbra(self, elements, umbral_track_lines(elements))

    # Where a hybrid eclipse turns between annular and total, its umbra narrows to nothing,
    # and the track's outline, traced in pieces either side, runs along the central line
    # between them: 1987-03-29's is still everywhere its umbra touches, to within half the
    # width too narrow to trace (~2 km)
    def test_hybrid_joined(self):
        elements = BesselianElements(json.loads(DEFAULT_ELEMENTS_FILE.read_text())['1987-03-29'])
        assert_contains_umbra(self, elements, umbral_track_lines(elements), km=2.5)


def assert_contains_umbra(test, elements, lines, samples=120, km=1.5):
    """Every vertex of the umbra's outline, through its window, is in the outline north,
    then south back (with great circle arcs between its points, as the site draws it), or
    within km of it"""
    outline = lines['north'] + lines['south'][::-1]
    start, end = shadow_window(elements)
    for i in range(samples + 1):
        utc = start + (end - start) * i / samples
        for p in shadow_outline(elements, utc, 48) or []:
            if not in_polygon(p, outline):
                test.assertLess(km_to_arcs(p, outline), km, '%s at %s' % (p, utc))


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def in_polygon(p, polygon):
    """Whether (lon, lat) p is inside a polygon of (lon, lat) with great circle arcs for
    edges (less than a hemisphere), by how many times it winds around p"""
    u = unit(*p)
    vectors = [unit(*q) for q in polygon]
    winding = 0.0
    for a, b in zip(vectors, vectors[1:] + vectors[:1]):
        winding += math.atan2(_dot(u, _cross(a, b)), _dot(a, b) - _dot(u, a) * _dot(u, b))
    return abs(winding) > math.pi


def km_to_arcs(p, polygon):
    """The distance in km (on a sphere) from (lon, lat) p to a closed polygon of (lon, lat)
    with great circle arcs for edges"""
    u = unit(*p)
    vectors = [unit(*q) for q in polygon]
    best = math.pi
    for a, b in zip(vectors, vectors[1:] + vectors[:1]):
        n = _cross(a, b)
        length = math.sqrt(_dot(n, n))
        if length > 1e-15:
            n = tuple(v / length for v in n)
            q = tuple(x - _dot(u, n) * y for x, y in zip(u, n))  # u's foot on the arc's great circle
            if _dot(_cross(a, q), n) >= 0 and _dot(_cross(q, b), n) >= 0:
                best = min(best, math.asin(min(1.0, abs(_dot(u, n)))))
                continue
        best = min(best, *(math.acos(max(-1.0, min(1.0, _dot(u, v)))) for v in (a, b)))
    return best * 6371.0
