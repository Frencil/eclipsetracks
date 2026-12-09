import json
import unittest
from pathlib import Path

from eclipsescraper.outlines import (
    TOLERANCE_DEG, _vector, century_of, decode, encode, outline_from_czml, simplify,
)

FIXTURES = Path(__file__).parent / "fixtures"


class OutlinesTestCase(unittest.TestCase):

    def test_century_of(self):
        self.assertEqual(century_of('2015-03-20'), 2000)
        self.assertEqual(century_of('1999-08-11'), 1900)
        self.assertEqual(century_of('-0584-05-28'), -600)

    # Points along one great circle reduce to its ends; a point off it is kept
    def test_simplify(self):
        line = [(lon, 0.0) for lon in range(0, 50, 5)]
        self.assertEqual(simplify(line), [(0, 0.0), (45, 0.0)])
        bent = line[:5] + [(25, 1.0)] + line[6:]
        self.assertEqual(simplify(bent), [(0, 0.0), (20, 0.0), (25, 1.0), (30, 0.0), (45, 0.0)])

    # No point dropped strays further than the tolerance from the great circle arc between
    # the kept points on either side of it
    def test_simplify_tolerance(self):
        import math
        line = [(i * 0.2, 3 * math.sin(i / 40)) for i in range(400)]
        kept = simplify(line)
        self.assertLess(len(kept), len(line) / 4)
        self.assertEqual((kept[0], kept[-1]), (line[0], line[-1]))
        indices = [line.index(p) for p in kept]
        for first, last in zip(indices, indices[1:]):
            a, b = _vector(*line[first]), _vector(*line[last])
            n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
            length = math.sqrt(sum(c * c for c in n))
            for p in line[first + 1:last]:
                v = _vector(*p)
                off = math.degrees(math.asin(abs(sum(x * y for x, y in zip(v, n))) / length))
                self.assertLessEqual(off, TOLERANCE_DEG + 1e-9)

    def test_round_trip(self):
        outlines = [
            ('2015-03-20', [(170.0, 60.0), (179.99, 70.5), (-179.5, 71.25), (-170.0, 65.0)]),
            ('-0584-05-28', [(30.0, 35.0), (31.0, 36.0)]),
        ]
        decoded = decode(encode(outlines))
        self.assertEqual(decoded[0][0], '2015-03-20')
        # Longitudes come back continuous across the antimeridian
        self.assertEqual(decoded[0][1], [(170.0, 60.0), (179.99, 70.5), (180.5, 71.25), (190.0, 65.0)])
        self.assertEqual(decoded[1], ('-0584-05-28', [(30.0, 35.0), (31.0, 36.0)]))

    # A real track: far fewer points, all within the tolerance (plus rounding) of the full
    # outline's points
    def test_outline_from_czml(self):
        from eclipsescraper import EclipseTrack
        from datetime import date
        track = EclipseTrack(date(2015, 3, 20))
        track.loadFromRawHTML((FIXTURES / 'SE2015Mar20Tpath.html').read_bytes().decode('utf-8', 'ignore'))
        czml = json.loads(track.czml().dumps())
        full = czml[1]['polygon']['positions']['cartographicDegrees']
        full_points = [(full[i], full[i + 1]) for i in range(0, len(full), 3)]
        points = outline_from_czml(czml)
        self.assertLess(len(points), len(full_points))
        self.assertEqual(points[0], full_points[0])
        self.assertEqual(points[-1], full_points[-1])
        self.assertTrue(set(points) <= set(full_points))
