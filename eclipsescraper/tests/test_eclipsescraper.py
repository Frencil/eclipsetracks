import json
import unittest
from unittest import mock
from datetime import date, datetime, timedelta
from pathlib import Path

from eclipsescraper import EclipseTrack, main
from eclipsescraper.cli import load_events_index
from eclipsescraper.outlines import decode
from .czml_normalize import normalize_czml

FIXTURES = Path(__file__).parent / "fixtures"


# NASA pages are Latin-1; decode the same way the scraper does
def seed_cache(cache_dir, url, text):
    from eclipsescraper.common import cache_path
    path = cache_path(url, cache_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def read_fixture(name):
    return (FIXTURES / name).read_bytes().decode('utf-8', 'ignore')

def without_properties(czml):
    """A track's CZML without its track_properties packet (newer than the saved fixtures),
    which must be there"""
    assert any(p['id'].startswith('track_properties_') for p in czml)
    return [p for p in czml if not p['id'].startswith('track_properties_')]


class BaseClassesTestCase(unittest.TestCase):

    test_html = {}
    expected_track = {}
    expected_czml = {}

    # Define values for source html and expected tracks by event
    test_html['20170821'] = """foo<pre>
M:S                 Central
Universal  Northern Limit      Southern Limit       Central Line     Diam.  Sun Sun Path   Line
         ------------------  ------------------  ------------------  Ratio  Alt Azm Width Durat.
  Time   Latitude Longitude  Latitude Longitude  Latitude Longitude
          &#176;   &#180;     &#176;   &#180;      &#176;   &#180;     &#176;   &#180;      &#176;   &#180;     &#176;   &#180;            &#176;   &#176;   km
  
 Limits  39 59.7N 171 44.9W  39 28.8N 171 26.0W  39 44.2N 171 35.4W  1.016   0   -   62  00m51.6s
 16:50   41 29.7N 164 30.3W  41 25.2N 161 24.4W  41 29.2N 162 51.0W  1.018   7  80   70  01m01.6s
 18:00   41 20.0N 098 08.9W  40 20.6N 098 27.7W  40 50.3N 098 18.3W  1.030  60 162  112  02m35.7s
 20:00   13 39.6N 036 48.6W  13 28.6N 038 28.0W  13 34.6N 037 39.5W  1.017  11 280   71  01m02.5s
 Limits  11 15.6N 027 19.9W  10 46.9N 027 33.1W  11 01.2N 027 26.5W  1.014   0   -   57  00m47.1s
</pre>bar"""
    expected_track['20170821'] = {'date': date(2017, 8, 21),
                                  'type': 'unknown',
                                  'columns': ['Time', 'NorthLimitLat', 'NorthLimitLon',
                                              'SouthLimitLat', 'SouthLimitLon', 'CentralLat', 'CentralLon',
                                              'MSDiamRatio', 'SunAltitude', 'SunAzimuth', 'PathWidth', 'CentralLineDuration'],
                                  'time': ['16:50', '18:00', '20:00'],
                                  'position': {'north': [(-164.505, 41.495), (-98.148, 41.333), (-36.81, 13.66)],
                                               'central': [(-162.85, 41.487), (-98.305, 40.838), (-37.658, 13.577)],
                                               'south': [(-161.407, 41.42), (-98.462, 40.343), (-38.467, 13.477)]},
                                  'ms_diam_ratio': [1.018, 1.03, 1.017],
                                  'sun_altitude': [7.0, 60.0, 11.0],
                                  'sun_azimuth': [80.0, 162.0, 280.0],
                                  'path_width': [70.0, 112.0, 71.0],
                                  'central_line_duration': ['01m01.6s', '02m35.7s', '01m02.5s'],
                                  'limits': { 'north': [(-171.748, 39.995), (-27.332, 11.26)],
                                              'central': [(-171.59, 39.737), (-27.442, 11.02)],
                                              'south': [(-171.433, 39.48), (-27.552, 10.782)],
                                              'ms_diam_ratio': [1.016, 1.014], 'sun_azimuth': [None, None], 'sun_altitude': [0.0, 0.0],
                                              'path_width': [62.0, 57.0], 'central_line_duration': ['00m51.6s', '00m47.1s']},

                                  }

    expected_czml['20170821'] = """[{"id": "document", "version": "1.1", "name": "EclipseTracks.org 2017-08-21", "clock": {"interval": "2017-08-21T16:50:00Z/2017-08-21T20:00:00Z", "currentTime": "2017-08-21T16:50:00Z", "multiplier": 300, "range": "LOOP_STOP", "step": "SYSTEM_CLOCK_MULTIPLIER"}}, {"id": "track_length_fill_2017-08-21", "polygon": {"positions": {"cartographicDegrees": [-164.505, 41.495, 0.0, -98.148, 41.333, 0.0, -36.81, 13.66, 0.0, -38.467, 13.477, 0.0, -98.462, 40.343, 0.0, -161.407, 41.42, 0.0]}, "show": true, "material": {"solidColor": {"color": {"rgba": [0, 0, 0, 90]}}}}}, {"id": "track_north_line_2017-08-21", "polyline": {"positions": {"cartographicDegrees": [-164.505, 41.495, 0.0, -98.148, 41.333, 0.0, -36.81, 13.66, 0.0]}, "show": true, "width": 2, "material": {"solidColor": {"color": {"rgba": [232, 72, 68, 255]}}}, "clampToGround": true}}, {"id": "track_central_line_2017-08-21", "polyline": {"positions": {"cartographicDegrees": [-162.85, 41.487, 0.0, -98.305, 40.838, 0.0, -37.658, 13.577, 0.0]}, "show": true, "width": 2, "material": {"solidColor": {"color": {"rgba": [241, 226, 57, 255]}}}, "clampToGround": true}}, {"id": "track_south_line_2017-08-21", "polyline": {"positions": {"cartographicDegrees": [-161.407, 41.42, 0.0, -98.462, 40.343, 0.0, -38.467, 13.477, 0.0]}, "show": true, "width": 2, "material": {"solidColor": {"color": {"rgba": [232, 72, 68, 255]}}}, "clampToGround": true}}, {"id": "approximated_umbral_shadow_2017-08-21", "position": {"cartographicDegrees": ["2017-08-21T16:50:00Z", -162.85, 41.487, 0.0, "2017-08-21T18:00:00Z", -98.305, 40.838, 0.0, "2017-08-21T20:00:00Z", -37.658, 13.577, 0.0]}, "ellipse": {"semiMajorAxis": {"number": ["2017-08-21T16:50:00Z", 129480.146, "2017-08-21T18:00:00Z", 56542.367, "2017-08-21T20:00:00Z", 90240.032]}, "semiMinorAxis": {"number": ["2017-08-21T16:50:00Z", 10070.678, "2017-08-21T18:00:00Z", 37694.912, "2017-08-21T20:00:00Z", 11029.337]}, "show": true, "rotation": {"number": ["2017-08-21T16:50:00Z", -0.032, "2017-08-21T18:00:00Z", -1.806, "2017-08-21T20:00:00Z", -3.028]}, "granularity": 0.002, "fill": true, "material": {"solidColor": {"color": {"rgba": [0, 0, 0, 160]}}}}}]"""

    expected_czml['20150320'] = """[{"id": "document", "version": "1.1", "name": "EclipseTracks.org 2015-03-20", "clock": {"interval": "2015-03-20T09:18:00Z/2015-03-20T10:14:00Z", "currentTime": "2015-03-20T09:18:00Z", "multiplier": 300, "range": "LOOP_STOP", "step": "SYSTEM_CLOCK_MULTIPLIER"}}, {"id": "track_length_fill_2015-03-20", "polygon": {"positions": {"cartographicDegrees": [-37.218, 56.167, 0.0, -33.195, 56.785, 0.0, -30.188, 57.413, 0.0, -27.697, 58.052, 0.0, -25.523, 58.702, 0.0, -23.572, 59.365, 0.0, -21.783, 60.04, 0.0, -20.117, 60.73, 0.0, -18.547, 61.437, 0.0, -17.053, 62.157, 0.0, -15.622, 62.897, 0.0, -14.237, 63.653, 0.0, -12.892, 64.433, 0.0, -11.577, 65.235, 0.0, -10.283, 66.06, 0.0, -9.003, 66.915, 0.0, -7.733, 67.8, 0.0, -6.463, 68.72, 0.0, -5.19, 69.678, 0.0, -3.907, 70.683, 0.0, -2.607, 71.74, 0.0, -1.285, 72.86, 0.0, 0.065, 74.055, 0.0, 1.447, 75.345, 0.0, 2.857, 76.757, 0.0, 4.272, 78.333, 0.0, 5.608, 80.155, 0.0, 6.483, 82.395, 0.0, 3.503, 85.655, 0.0, 21.808, 77.488, 0.0, 18.643, 75.962, 0.0, 16.012, 74.59, 0.0, 13.732, 73.332, 0.0, 11.697, 72.163, 0.0, 9.842, 71.067, 0.0, 8.125, 70.03, 0.0, 6.513, 69.043, 0.0, 4.987, 68.102, 0.0, 3.525, 67.198, 0.0, 2.115, 66.328, 0.0, 0.745, 65.488, 0.0, -0.595, 64.677, 0.0, -1.912, 63.888, 0.0, -3.215, 63.123, 0.0, -4.51, 62.378, 0.0, -5.805, 61.653, 0.0, -7.107, 60.945, 0.0, -8.42, 60.253, 0.0, -9.755, 59.577, 0.0, -11.117, 58.913, 0.0, -12.517, 58.265, 0.0, -13.963, 57.628, 0.0, -15.468, 57.003, 0.0, -17.048, 56.392, 0.0, -18.722, 55.79, 0.0, -20.513, 55.198, 0.0, -22.463, 54.618, 0.0, -24.623, 54.048, 0.0]}, "show": true, "material": {"solidColor": {"color": {"rgba": [0, 0, 0, 90]}}}}}, {"id": "track_north_line_2015-03-20", "polyline": {"positions": {"cartographicDegrees": [-37.218, 56.167, 0.0, -33.195, 56.785, 0.0, -30.188, 57.413, 0.0, -27.697, 58.052, 0.0, -25.523, 58.702, 0.0, -23.572, 59.365, 0.0, -21.783, 60.04, 0.0, -20.117, 60.73, 0.0, -18.547, 61.437, 0.0, -17.053, 62.157, 0.0, -15.622, 62.897, 0.0, -14.237, 63.653, 0.0, -12.892, 64.433, 0.0, -11.577, 65.235, 0.0, -10.283, 66.06, 0.0, -9.003, 66.915, 0.0, -7.733, 67.8, 0.0, -6.463, 68.72, 0.0, -5.19, 69.678, 0.0, -3.907, 70.683, 0.0, -2.607, 71.74, 0.0, -1.285, 72.86, 0.0, 0.065, 74.055, 0.0, 1.447, 75.345, 0.0, 2.857, 76.757, 0.0, 4.272, 78.333, 0.0, 5.608, 80.155, 0.0, 6.483, 82.395, 0.0, 3.503, 85.655, 0.0]}, "show": true, "width": 2, "material": {"solidColor": {"color": {"rgba": [232, 72, 68, 255]}}}, "clampToGround": true}}, {"id": "track_central_line_2015-03-20", "polyline": {"positions": {"cartographicDegrees": [-29.712, 55.115, 0.0, -27.053, 55.705, 0.0, -24.765, 56.307, 0.0, -22.727, 56.92, 0.0, -20.867, 57.545, 0.0, -19.143, 58.18, 0.0, -17.523, 58.828, 0.0, -15.987, 59.49, 0.0, -14.513, 60.165, 0.0, -13.093, 60.857, 0.0, -11.713, 61.562, 0.0, -10.365, 62.285, 0.0, -9.038, 63.025, 0.0, -7.725, 63.787, 0.0, -6.422, 64.568, 0.0, -5.117, 65.375, 0.0, -3.805, 66.208, 0.0, -2.478, 67.068, 0.0, -1.13, 67.962, 0.0, 0.253, 68.892, 0.0, 1.68, 69.863, 0.0, 3.163, 70.883, 0.0, 4.722, 71.96, 0.0, 6.378, 73.102, 0.0, 8.163, 74.327, 0.0, 10.125, 75.655, 0.0, 12.335, 77.118, 0.0, 14.927, 78.773, 0.0, 18.18, 80.72, 0.0]}, "show": true, "width": 2, "material": {"solidColor": {"color": {"rgba": [241, 226, 57, 255]}}}, "clampToGround": true}}, {"id": "track_south_line_2015-03-20", "polyline": {"positions": {"cartographicDegrees": [-24.623, 54.048, 0.0, -22.463, 54.618, 0.0, -20.513, 55.198, 0.0, -18.722, 55.79, 0.0, -17.048, 56.392, 0.0, -15.468, 57.003, 0.0, -13.963, 57.628, 0.0, -12.517, 58.265, 0.0, -11.117, 58.913, 0.0, -9.755, 59.577, 0.0, -8.42, 60.253, 0.0, -7.107, 60.945, 0.0, -5.805, 61.653, 0.0, -4.51, 62.378, 0.0, -3.215, 63.123, 0.0, -1.912, 63.888, 0.0, -0.595, 64.677, 0.0, 0.745, 65.488, 0.0, 2.115, 66.328, 0.0, 3.525, 67.198, 0.0, 4.987, 68.102, 0.0, 6.513, 69.043, 0.0, 8.125, 70.03, 0.0, 9.842, 71.067, 0.0, 11.697, 72.163, 0.0, 13.732, 73.332, 0.0, 16.012, 74.59, 0.0, 18.643, 75.962, 0.0, 21.808, 77.488, 0.0]}, "show": true, "width": 2, "material": {"solidColor": {"color": {"rgba": [232, 72, 68, 255]}}}, "clampToGround": true}}, {"id": "approximated_umbral_shadow_2015-03-20", "position": {"cartographicDegrees": ["2015-03-20T09:18:00Z", -29.712, 55.115, 0.0, "2015-03-20T09:20:00Z", -27.053, 55.705, 0.0, "2015-03-20T09:22:00Z", -24.765, 56.307, 0.0, "2015-03-20T09:24:00Z", -22.727, 56.92, 0.0, "2015-03-20T09:26:00Z", -20.867, 57.545, 0.0, "2015-03-20T09:28:00Z", -19.143, 58.18, 0.0, "2015-03-20T09:30:00Z", -17.523, 58.828, 0.0, "2015-03-20T09:32:00Z", -15.987, 59.49, 0.0, "2015-03-20T09:34:00Z", -14.513, 60.165, 0.0, "2015-03-20T09:36:00Z", -13.093, 60.857, 0.0, "2015-03-20T09:38:00Z", -11.713, 61.562, 0.0, "2015-03-20T09:40:00Z", -10.365, 62.285, 0.0, "2015-03-20T09:42:00Z", -9.038, 63.025, 0.0, "2015-03-20T09:44:00Z", -7.725, 63.787, 0.0, "2015-03-20T09:46:00Z", -6.422, 64.568, 0.0, "2015-03-20T09:48:00Z", -5.117, 65.375, 0.0, "2015-03-20T09:50:00Z", -3.805, 66.208, 0.0, "2015-03-20T09:52:00Z", -2.478, 67.068, 0.0, "2015-03-20T09:54:00Z", -1.13, 67.962, 0.0, "2015-03-20T09:56:00Z", 0.253, 68.892, 0.0, "2015-03-20T09:58:00Z", 1.68, 69.863, 0.0, "2015-03-20T10:00:00Z", 3.163, 70.883, 0.0, "2015-03-20T10:02:00Z", 4.722, 71.96, 0.0, "2015-03-20T10:04:00Z", 6.378, 73.102, 0.0, "2015-03-20T10:06:00Z", 8.163, 74.327, 0.0, "2015-03-20T10:08:00Z", 10.125, 75.655, 0.0, "2015-03-20T10:10:00Z", 12.335, 77.118, 0.0, "2015-03-20T10:12:00Z", 14.927, 78.773, 0.0, "2015-03-20T10:14:00Z", 18.18, 80.72, 0.0]}, "ellipse": {"semiMajorAxis": {"number": ["2015-03-20T09:18:00Z", 418193.441, "2015-03-20T09:20:00Z", 357835.511, "2015-03-20T09:22:00Z", 323476.767, "2015-03-20T09:24:00Z", 300609.109, "2015-03-20T09:26:00Z", 284198.933, "2015-03-20T09:28:00Z", 272005.261, "2015-03-20T09:30:00Z", 262506.04, "2015-03-20T09:32:00Z", 255077.719, "2015-03-20T09:34:00Z", 249348.021, "2015-03-20T09:36:00Z", 244659.442, "2015-03-20T09:38:00Z", 241231.351, "2015-03-20T09:40:00Z", 238483.144, "2015-03-20T09:42:00Z", 236724.957, "2015-03-20T09:44:00Z", 235693.884, "2015-03-20T09:46:00Z", 235229.758, "2015-03-20T09:48:00Z", 235570.58, "2015-03-20T09:50:00Z", 236553.298, "2015-03-20T09:52:00Z", 238410.267, "2015-03-20T09:54:00Z", 240985.37, "2015-03-20T09:56:00Z", 244607.531, "2015-03-20T09:58:00Z", 249336.511, "2015-03-20T10:00:00Z", 255551.168, "2015-03-20T10:02:00Z", 263467.863, "2015-03-20T10:04:00Z", 273867.421, "2015-03-20T10:06:00Z", 287764.188, "2015-03-20T10:08:00Z", 306719.193, "2015-03-20T10:10:00Z", 334383.249, "2015-03-20T10:12:00Z", 379149.057, "2015-03-20T10:14:00Z", 474338.231]}, "semiMinorAxis": {"number": ["2015-03-20T09:18:00Z", 46465.938, "2015-03-20T09:20:00Z", 43735.451, "2015-03-20T09:22:00Z", 46724.422, "2015-03-20T09:24:00Z", 46761.417, "2015-03-20T09:26:00Z", 47366.489, "2015-03-20T09:28:00Z", 48356.491, "2015-03-20T09:30:00Z", 46667.74, "2015-03-20T09:32:00Z", 48181.347, "2015-03-20T09:34:00Z", 47099.071, "2015-03-20T09:36:00Z", 48931.888, "2015-03-20T09:38:00Z", 48246.27, "2015-03-20T09:40:00Z", 47696.629, "2015-03-20T09:42:00Z", 47344.991, "2015-03-20T09:44:00Z", 47138.777, "2015-03-20T09:46:00Z", 47045.952, "2015-03-20T09:48:00Z", 47114.116, "2015-03-20T09:50:00Z", 47310.66, "2015-03-20T09:52:00Z", 47682.053, "2015-03-20T09:54:00Z", 48197.074, "2015-03-20T09:56:00Z", 46203.645, "2015-03-20T09:58:00Z", 47096.897, "2015-03-20T10:00:00Z", 45431.319, "2015-03-20T10:02:00Z", 46838.731, "2015-03-20T10:04:00Z", 45644.57, "2015-03-20T10:06:00Z", 44763.318, "2015-03-20T10:08:00Z", 44303.883, "2015-03-20T10:10:00Z", 44584.433, "2015-03-20T10:12:00Z", 46340.44, "2015-03-20T10:14:00Z", 47433.823]}, "show": true, "rotation": {"number": ["2015-03-20T09:18:00Z", -0.285, "2015-03-20T09:20:00Z", -0.343, "2015-03-20T09:22:00Z", -0.391, "2015-03-20T09:24:00Z", -0.432, "2015-03-20T09:26:00Z", -0.469, "2015-03-20T09:28:00Z", -0.504, "2015-03-20T09:30:00Z", -0.537, "2015-03-20T09:32:00Z", -0.568, "2015-03-20T09:34:00Z", -0.599, "2015-03-20T09:36:00Z", -0.627, "2015-03-20T09:38:00Z", -0.656, "2015-03-20T09:40:00Z", -0.684, "2015-03-20T09:42:00Z", -0.713, "2015-03-20T09:44:00Z", -0.741, "2015-03-20T09:46:00Z", -0.769, "2015-03-20T09:48:00Z", -0.797, "2015-03-20T09:50:00Z", -0.826, "2015-03-20T09:52:00Z", -0.855, "2015-03-20T09:54:00Z", -0.885, "2015-03-20T09:56:00Z", -0.916, "2015-03-20T09:58:00Z", -0.948, "2015-03-20T10:00:00Z", -0.982, "2015-03-20T10:02:00Z", -1.017, "2015-03-20T10:04:00Z", -1.054, "2015-03-20T10:06:00Z", -1.094, "2015-03-20T10:08:00Z", -1.136, "2015-03-20T10:10:00Z", -1.182, "2015-03-20T10:12:00Z", -1.228, "2015-03-20T10:14:00Z", -1.251]}, "granularity": 0.002, "fill": true, "material": {"solidColor": {"color": {"rgba": [0, 0, 0, 160]}}}}}]"""


    # Test creation of a track object
    def test_Initialize(self):

        test_date = date(2017, 8, 21)
        test_track = EclipseTrack(test_date)
        expected_track = {'date': date(2017, 8, 21),
                          'type': 'unknown',
                          'time': [],
                          'columns': ['Time', 'NorthLimitLat', 'NorthLimitLon',
                                      'SouthLimitLat', 'SouthLimitLon', 'CentralLat', 'CentralLon',
                                      'MSDiamRatio', 'SunAltitude', 'SunAzimuth', 'PathWidth', 'CentralLineDuration'],
                          'position': {'north': [], 'central': [], 'south': []},
                          'ms_diam_ratio': [],
                          'sun_altitude': [],
                          'sun_azimuth': [],
                          'path_width': [],
                          'central_line_duration': [],
                          'limits': { 'north': [], 'south': [], 'central': [], 'ms_diam_ratio': [],
                                      'sun_altitude': [], 'sun_azimuth': [], 'path_width': [], 'central_line_duration': [] },
                          }
        self.maxDiff = None
        self.assertEqual(test_track.data(), expected_track)

    # Parse a full saved copy of the 2015-03-20 path page (no network access in tests)
    def test_Scrape20150320_fixture(self):

        test_track = EclipseTrack(date(2015, 3, 20))
        test_track.setTypeFromURL('https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2015Mar20Tpath.html')
        test_track.loadFromRawHTML(read_fixture('SE2015Mar20Tpath.html'))

        self.assertEqual(test_track.json(), {'iso': '2015-03-20',
                                             'type': 'total',
                                             'regions': ['arctic', 'europe', 'north atlantic']})
        self.assertEqual(normalize_czml(without_properties(json.loads(test_track.czml().dumps()))),
                         normalize_czml(json.loads(self.expected_czml['20150320'])[:-1]))

    # Test the full scraping of the 2017-08-21 event (abbreviated).
    def test_Scrape20170821_loadFromRawHTML(self):

        self.maxDiff = None

        test_date = date(2017, 8, 21)
        test_track = EclipseTrack(test_date)
        test_html = self.test_html['20170821']
        test_track.loadFromRawHTML(test_html)
        self.assertEqual(test_track.data(), self.expected_track['20170821'])

        self.assertEqual(normalize_czml(without_properties(json.loads(test_track.czml().dumps()))),
                         normalize_czml(json.loads(self.expected_czml['20170821'])[:-1]))

        test_json = test_track.json()
        self.assertEqual(test_json, {'iso': '2017-08-21',
                                     'type': 'unknown',
                                     'regions': ['north america', 'north atlantic', 'north pacific']})


    # Tracks that cross 00:00 UT must keep increasing timestamps, with the event date
    # attached to the side of midnight containing greatest eclipse (max sun altitude)
    def test_MidnightCrossing(self):

        def row(t, alt):
            return (" %s   41 29.7N 164 30.3W  41 25.2N 161 24.4W  41 29.2N 162 51.0W  1.018  %2d  80   70  01m01.6s\n"
                    % (t, alt))
        limits = " Limits  39 59.7N 171 44.9W  39 28.8N 171 26.0W  39 44.2N 171 35.4W  1.016   0   -   62  00m51.6s\n"

        # Greatest eclipse before midnight: later rows roll over to the next day
        track = EclipseTrack(date(2052, 9, 22))
        track.loadFromRawHTML("<pre>" + limits + row("23:58", 60) + row("00:00", 50) + row("00:02", 40) + limits + "</pre>")
        self.assertEqual([d.isoformat() for d in track.datetimes()],
                         ['2052-09-22T23:58:00+00:00', '2052-09-23T00:00:00+00:00', '2052-09-23T00:02:00+00:00'])

        # Greatest eclipse after midnight: earlier rows belong to the previous day
        track = EclipseTrack(date(2052, 9, 22))
        track.loadFromRawHTML("<pre>" + limits + row("23:58", 40) + row("00:00", 50) + row("00:02", 60) + limits + "</pre>")
        self.assertEqual([d.isoformat() for d in track.datetimes()],
                         ['2052-09-21T23:58:00+00:00', '2052-09-22T00:00:00+00:00', '2052-09-22T00:02:00+00:00'])

        czml = json.loads(track.czml().dumps())
        self.assertEqual(czml[0]['clock']['interval'], '2052-09-21T23:58:00Z/2052-09-22T00:02:00Z')

    # With modeled lines, the track is drawn from them, its outline joined at each end
    # through the central line's end
    def test_czml_with_lines(self):
        track = EclipseTrack(date(2027, 2, 6))
        track.loadFromRawHTML(read_fixture('SE2027Feb06Apath.html'))
        lines = {'north': [(0, 1), (10, 1)], 'central': [(-1, 0), (11, 0)], 'south': [(0, -1), (10, -1)],
                 'start': [(-1, 0)], 'end': [(11, 0)]}
        packets = {p['id']: p for p in json.loads(track.czml(lines=lines).dumps())}
        self.assertEqual(packets['track_central_line_2027-02-06']['polyline']['positions']['cartographicDegrees'],
                         [-1, 0, 0, 11, 0, 0])
        self.assertEqual(packets['track_length_fill_2027-02-06']['polygon']['positions']['cartographicDegrees'],
                         [0, 1, 0, 10, 1, 0, 11, 0, 0, 10, -1, 0, 0, -1, 0, -1, 0, 0])
        # The Moon's apparent diameter over the Sun's along the track, least and greatest
        self.assertEqual(packets['track_properties_2027-02-06']['properties'], {'diameterRatio': [0.914, 0.928]})

    # Where the limits meet at their ends (outlining the area the umbra sweeps), the outline
    # doesn't repeat those points; and with no central line (a non-central eclipse) there's
    # no central line packet
    def test_czml_with_swept_lines(self):
        track = EclipseTrack(date(2027, 2, 6))
        track.loadFromRawHTML(read_fixture('SE2027Feb06Apath.html'))
        lines = {'north': [(0, 0), (5, 1), (10, 0)], 'central': [], 'south': [(0, 0), (5, -1), (10, 0)],
                 'start': [], 'end': []}
        packets = {p['id']: p for p in json.loads(track.czml(lines=lines).dumps())}
        self.assertNotIn('track_central_line_2027-02-06', packets)
        self.assertEqual(packets['track_length_fill_2027-02-06']['polygon']['positions']['cartographicDegrees'],
                         [0, 0, 0, 5, 1, 0, 10, 0, 0, 5, -1, 0])

    def test_czml_with_axis(self):
        # The central line's points with their times go on its packet, as seconds after the first
        track = EclipseTrack(date(2027, 2, 6))
        track.loadFromRawHTML(read_fixture('SE2027Feb06Apath.html'))
        t0 = datetime(2027, 2, 6, 14, 0, 0, 250000)
        lines = {'north': [(0, 1), (10, 1)], 'central': [(0, 0), (10, 0)], 'south': [(0, -1), (10, -1)],
                 'start': [], 'end': [],
                 'axis': [(t0, 0, 0), (t0 + timedelta(seconds=30), 5.123456, 0.5), (t0 + timedelta(seconds=60), 10, 0)]}
        packets = {p['id']: p for p in json.loads(track.czml(lines=lines).dumps())}
        self.assertEqual(packets['track_central_line_2027-02-06']['properties']['axis'],
                         {'epoch': '2027-02-06T14:00:00.250Z', 'samples': [0, 0, 0, 30, 5.1235, 0.5, 60, 10, 0]})
        self.assertNotIn('properties', packets['track_north_line_2027-02-06'])

    def test_czml_with_axis_contacts(self):
        # With when the umbra reaches and leaves each point: seconds before and after it's centred
        track = EclipseTrack(date(2027, 2, 6))
        track.loadFromRawHTML(read_fixture('SE2027Feb06Apath.html'))
        t0 = datetime(2027, 2, 6, 14, 0, 0)
        s = lambda seconds: t0 + timedelta(seconds=seconds)
        lines = {'north': [(0, 1), (10, 1)], 'central': [(0, 0), (10, 0)], 'south': [(0, -1), (10, -1)],
                 'start': [], 'end': [],
                 'axis': [(t0, 0, 0, s(-100.04), s(101)), (s(30), 10, 0, None, s(130.5))]}
        packets = {p['id']: p for p in json.loads(track.czml(lines=lines).dumps())}
        axis = packets['track_central_line_2027-02-06']['properties']['axis']
        self.assertEqual(axis['samples'], [0, 0, 0, 30, 10, 0])
        self.assertEqual(axis['contacts'], [100.0, 101, None, 100.5])


class CommandLineTestCase(unittest.TestCase):

    # Run the CLI end to end against a temporary czml dir using a pre-seeded page cache. Tests
    # that aren't about shadows switch them off (there's no 2015-03-20 elements fixture), so
    # they don't depend on which events has_umbral_shadow() selects
    @mock.patch('eclipsescraper.cli.has_umbral_shadow', return_value=False)
    def test_main(self, _has_umbral_shadow):
        import tempfile
        url = 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2015Mar20Tpath.html'
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            seed_cache(tmp / 'cache', url, read_fixture('SE2015Mar20Tpath.html'))
            (tmp / 'events.txt').write_text('2015-03-20,%s\n' % url)
            self.assertEqual(main(['--czml-dir', str(tmp), '--cache-dir', str(tmp / 'cache'),
                                   '--elements-file', str(tmp / 'elements.json'), 'czml']), 0)
            raw = json.loads((tmp / 'events.json').read_text())
            self.assertEqual(raw, {'regions': ['arctic', 'europe', 'north atlantic'],
                                   'events': [['2015-03-20', 'total', [0, 1, 2]]]})
            self.assertFalse((tmp / '2015-03-20.json').exists())
            # The century's outlines file holds the event's simplified outline
            [(iso, points)] = decode((tmp / 'outlines' / '2000.bin').read_bytes())
            self.assertEqual(iso, '2015-03-20')
            self.assertTrue(10 < len(points) < 100)
            self.assertEqual(json.loads((tmp / '2015-03-20.umbral_track.czml').read_text())[0]['id'], 'document')
            self.assertFalse((tmp / '2015-03-20.umbral_shadow.json').exists())

    # --tracks-only skips shadow and penumbral track generation but still flags them and
    # extends the clock
    def test_main_tracks_only(self):
        import tempfile
        from eclipsescraper.besselian import parse_beselm_html
        url = 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Feb06Apath.html'
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            seed_cache(tmp / 'cache', url, read_fixture('SE2027Feb06Apath.html'))
            (tmp / 'events.txt').write_text('2027-02-06,%s\n' % url)
            (tmp / 'elements.json').write_text(json.dumps(
                {'2027-02-06': parse_beselm_html(read_fixture('SE2027Feb06Abeselm.html'))}))
            self.assertEqual(main(['--czml-dir', str(tmp), '--cache-dir', str(tmp / 'cache'),
                                   '--elements-file', str(tmp / 'elements.json'),
                                   'czml', '--tracks-only']), 0)
            entry = load_events_index(tmp / 'events.json')['2027-02-06']
            self.assertTrue(entry['umbral_shadow'])
            self.assertTrue(entry['penumbral_shadow'])
            self.assertTrue(entry['penumbral_track'])
            self.assertFalse((tmp / '2027-02-06.penumbral_track.czml').exists())
            # The clock covers the penumbra, which is on the Earth longer than the umbra
            doc = json.loads((tmp / '2027-02-06.umbral_track.czml').read_text())
            self.assertEqual(doc[0]['clock']['interval'], '2027-02-06T12:57:35Z/2027-02-06T19:01:38Z')
            self.assertFalse((tmp / '2027-02-06.umbral_shadow.json').exists())
            self.assertFalse((tmp / '2027-02-06.penumbral_shadow.json').exists())

    # Generating a subset of events updates their entries in events.json and keeps the rest,
    # in events.txt order; the bad flag comes from events.txt and unlisted events are dropped
    @mock.patch('eclipsescraper.cli.has_umbral_shadow', return_value=False)
    def test_events_index_merge(self, _has_umbral_shadow):
        import tempfile
        url = 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2015Mar20Tpath.html'
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            seed_cache(tmp / 'cache', url, read_fixture('SE2015Mar20Tpath.html'))
            (tmp / 'events.txt').write_text(
                '2014-04-29,https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2014Apr29Apath.html\n'
                '2015-03-20,%s,bad\n'
                '2016-03-09,https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2016Mar09Tpath.html\n' % url)
            (tmp / 'events.json').write_text(json.dumps([
                {'iso': '2016-03-09', 'type': 'total', 'umbral_shadow': False},
                {'iso': '1999-08-11', 'type': 'total', 'umbral_shadow': False},
                {'iso': '2015-03-20', 'type': 'stale', 'umbral_shadow': False},
            ]))
            self.assertEqual(main(['--czml-dir', str(tmp), '--cache-dir', str(tmp / 'cache'),
                                   '--elements-file', str(tmp / 'elements.json'), 'czml', '2015-03-20']), 0)
            raw = json.loads((tmp / 'events.json').read_text())
            self.assertEqual([e[0] for e in raw['events']], ['2015-03-20', '2016-03-09'])
            self.assertEqual(raw['events'][0][1], 'total')
            self.assertEqual(raw['events'][0][3:], ['bad'])
            self.assertEqual(raw['events'][1], ['2016-03-09', 'total', []])
            # Read back, entries match what was written (the bad flag only lives in events.txt)
            self.assertEqual(load_events_index(tmp / 'events.json')['2016-03-09'],
                             {'iso': '2016-03-09', 'type': 'total', 'regions': [], 'umbral_shadow': False,
                              'penumbral_shadow': False, 'penumbral_track': False, 'packed_shadows': False})

    # An event selected for a shadow fails without Besselian elements rather than silently
    # getting no shadow (and keeps any existing index entry)
    @mock.patch('eclipsescraper.cli.has_umbral_shadow', return_value=True)
    def test_shadow_requires_elements(self, _has_umbral_shadow):
        import tempfile
        url = 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2015Mar20Tpath.html'
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            seed_cache(tmp / 'cache', url, read_fixture('SE2015Mar20Tpath.html'))
            (tmp / 'events.txt').write_text('2015-03-20,%s\n' % url)
            (tmp / 'events.json').write_text(json.dumps([{'iso': '2015-03-20', 'type': 'total', 'umbral_shadow': True}]))
            self.assertEqual(main(['--czml-dir', str(tmp), '--cache-dir', str(tmp / 'cache'),
                                   '--elements-file', str(tmp / 'elements.json'), 'czml']), 1)
            self.assertFalse((tmp / '2015-03-20.umbral_track.czml').exists())
            self.assertEqual(json.loads((tmp / 'events.json').read_text()),
                             {'regions': [], 'events': [['2015-03-20', 'total', [], 'umbral_shadow']]})

    # elements and czml never touch the network: an uncached page is an error, not a download
    def test_generation_is_offline(self):
        import tempfile
        url = 'https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2015Mar20Tpath.html'
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch('urllib.request.urlopen', side_effect=AssertionError('network used')):
            tmp = Path(tmp)
            (tmp / 'events.txt').write_text('2015-03-20,%s\n' % url)
            for command in ('elements', 'czml'):
                self.assertEqual(main(['--czml-dir', str(tmp), '--cache-dir', str(tmp / 'cache'),
                                       '--elements-file', str(tmp / 'elements.json'), command]), 1)
            self.assertFalse((tmp / '2015-03-20.umbral_track.czml').exists())

    # fetch downloads only what isn't cached (unless --refresh), into URL-mirroring paths
    def test_fetch(self):
        import tempfile
        from eclipsescraper.common import cache_path
        url = 'http://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2015Mar20Tpath.html'
        beselm = 'https://eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm2001/SE2015Mar20Tbeselm.html'
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / 'events.txt').write_text('2015-03-20,%s\n' % url)
            seed_cache(tmp / 'cache', url, 'cached path table')
            response = mock.MagicMock(status=200)
            response.__enter__.return_value.read.return_value = b'downloaded'
            response.__enter__.return_value.status = 200
            args = ['--czml-dir', str(tmp), '--cache-dir', str(tmp / 'cache'), 'fetch', '--delay', '0']
            with mock.patch('urllib.request.urlopen', return_value=response) as urlopen:
                self.assertEqual(main(args), 0)
                self.assertEqual([c.args[0].full_url for c in urlopen.call_args_list], [beselm])
                self.assertEqual(cache_path(beselm, tmp / 'cache'),
                                 tmp / 'cache/eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm2001/SE2015Mar20Tbeselm.html')
                self.assertEqual(cache_path(beselm, tmp / 'cache').read_text(), 'downloaded')
                self.assertEqual(main(args), 0)
                self.assertEqual(urlopen.call_count, 1)
                self.assertEqual(main(args + ['--refresh']), 0)
                self.assertEqual(urlopen.call_count, 3)
            self.assertEqual(cache_path(url, tmp / 'cache').read_text(), 'downloaded')


if __name__ == '__main__':
    unittest.main()
