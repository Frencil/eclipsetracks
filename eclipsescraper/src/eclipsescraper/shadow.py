"""Model the Moon's umbral (or antumbral) and penumbral shadows on the WGS-84 ellipsoid from Besselian elements.

Geometry
--------
The fundamental frame has its z axis along the shadow axis (toward the Moon/Sun), x toward
east in the Earth's equatorial plane, and y completing a right-handed set (toward north).
Its orientation in the Earth-fixed (ECEF) frame is given by the elements d (declination of
the axis) and mu (Greenwich hour angle of the axis, corrected from the ephemeris meridian).

The umbral cone has radius L2(zeta) = l2 - zeta * tan(f2) at height zeta above the
fundamental plane, centered on (x, y). A generator of the cone at angle Q is the line

    P(zeta) = (x + l2 cosQ) xhat + (y + l2 sinQ) yhat + zeta * (zhat - tan(f2) (cosQ xhat + sinQ yhat))

A negative L2 (total eclipse) is the same circle traversed from the opposite side, and a
hybrid eclipse's L2 passes smoothly through zero, so the signed radius is used throughout.

Seen along the shadow axis, the shadowed part of the Earth is the intersection of the cone's
disc with the Earth's silhouette (an ellipse). Both are convex, so the intersection is too,
and its boundary consists of:

  * cone generators that hit the Earth, at the first intersection coming from the Moon, and
  * points of the Earth's limb (tangent to the axis direction) that fall inside the cone,
    i.e. where the shadow hangs off the Earth near sunrise/sunset.

This holds whether or not the shadow axis itself meets the Earth, so it covers the whole time
the umbra touches the Earth, including the minutes when only part of it does.

The boundary is traced densely, ordered around its centroid on the fundamental plane, and
then resampled to a fixed number of vertices spaced by ground distance weighted toward curvy
parts (so long slivers along the sunrise/sunset line and their sharp corners are both well
represented).

All lengths are in units of the Earth's equatorial radius, as in the Besselian elements,
unless noted as km.
"""

import concurrent.futures
import datetime
import json
import math
import os


from .common import CZML_VERSION, PENUMBRAL_SHADOW_RGBA, PENUMBRAL_TRACK_LIMIT_RGBA, UMBRAL_SHADOW_RGBA
from .outlines import simplify

# WGS-84
WGS84_A = 6378137.0
WGS84_F = 1 / 298.257223563
_B = 1 - WGS84_F  # polar radius in equatorial radii
_B2 = _B * _B
_A_KM = WGS84_A / 1000

TWO_PI = 2 * math.pi


def fundamental_frame(d, mu):
    """Unit vectors (xhat, yhat, zhat) of the fundamental frame in ECEF coordinates."""
    cd, sd, cm, sm = math.cos(d), math.sin(d), math.cos(mu), math.sin(mu)
    zhat = (cd * cm, -cd * sm, sd)
    xhat = (sm, cm, 0.0)
    yhat = (-sd * cm, sd * sm, cd)
    return xhat, yhat, zhat


def _combine(*terms):
    return tuple(sum(c * v[i] for c, v in terms) for i in range(3))


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _m(v):
    """Apply the ellipsoid metric diag(1, 1, 1/b^2)."""
    return (v[0], v[1], v[2] / _B2)


def _intersect(origin, direction):
    """Intersect the line origin + s * direction with the ellipsoid.

    Returns (discriminant, s) where s is the larger root (nearest the Moon), or the point of
    closest approach in the metric if the line misses (negative discriminant).
    """
    md = _m(direction)
    a = _dot(direction, md)
    b = 2 * _dot(origin, md)
    c = _dot(origin, _m(origin)) - 1
    disc = b * b - 4 * a * c
    if disc < 0:
        return disc, -b / (2 * a)
    return disc, (-b + math.sqrt(disc)) / (2 * a)


def ecef_to_geodetic(p):
    """(lon, lat) in degrees for a point on (or very near) the ellipsoid surface."""
    x, y, z = p
    lon = math.degrees(math.atan2(y, x))
    lat = math.degrees(math.atan2(z, _B2 * math.hypot(x, y)))
    return lon, lat


class Cone:
    """A shadow cone: the umbra, or the contour of a given eclipse magnitude in the penumbra.

    Eclipse magnitude is the fraction of the Sun's diameter the Moon covers. On the
    fundamental plane a point at distance D from the shadow axis sees magnitude
    m = (L1 - D) / (L1 + L2), so the contour of magnitude m is the circle of radius
    L1 - m (L1 + L2). L1 and L2 are both linear in zeta, so that's a cone too, with
    l = l1 - m (l1 + l2) and tan f = tan f1 - m (tan f1 + tan f2): magnitude 0 is the
    penumbra's outer edge, and magnitude 1 the umbra (traversed from the opposite side).
    """

    def __init__(self, magnitude=None):
        self.magnitude = magnitude  # None: the umbra

    def at(self, v, elements):
        """(l, tan f) given element values v."""
        if self.magnitude is None:
            return v["l2"], elements.tan_f2
        m = self.magnitude
        return v["l1"] - m * (v["l1"] + v["l2"]), elements.tan_f1 - m * (elements.tan_f1 + elements.tan_f2)

    def __repr__(self):
        return "Cone(%r)" % self.magnitude


UMBRA = Cone()
PENUMBRA = Cone(0.0)


class ShadowSnapshot:
    """Shadow geometry at one instant."""

    def __init__(self, elements, utc, cone=UMBRA):
        v = elements.at(utc)
        self.x, self.y = v["x"], v["y"]
        self.l, self.tan_f = cone.at(v, elements)
        self.xhat, self.yhat, self.zhat = fundamental_frame(v["d"], v["mu"])
        self._mz = _m(self.zhat)
        self._zmz = _dot(self.zhat, self._mz)

    def generator(self, q):
        """Origin and direction of the cone generator at angle q."""
        cq, sq = math.cos(q), math.sin(q)
        origin = _combine((self.x + self.l * cq, self.xhat), (self.y + self.l * sq, self.yhat))
        direction = _combine((1.0, self.zhat), (-self.tan_f * cq, self.xhat), (-self.tan_f * sq, self.yhat))
        return origin, direction

    def cone_point(self, q):
        """ECEF point where the generator at angle q meets the sunlit Earth, or None.

        Generators are tilted from the axis by up to the Sun's semi-diameter (f2 ~ 0.27 deg),
        so near the terminator one can hit the Earth tens of km beyond the sunrise/sunset
        line. Those hits are on the night side (Sun's center below the horizon) and don't
        count; the limb bounds the shadow there instead.
        """
        origin, direction = self.generator(q)
        disc, s = _intersect(origin, direction)
        if disc < 0:
            return None
        p = _combine((1.0, origin), (s, direction))
        if _dot(_m(p), self.zhat) < 0:  # surface normal faces away from the Sun
            return None
        return p

    def cone_point_unchecked(self, q):
        """Where the generator at angle q meets (or passes closest to) the Earth, without the
        sunlit-side check. For angles between the corners of a partial shadow, where the
        point is valid by construction, this avoids precision-level misses near the corners."""
        origin, direction = self.generator(q)
        return _combine((1.0, origin), (_intersect(origin, direction)[1], direction))

    def limb_point_unchecked(self, phi):
        """The limb point in direction phi, whether or not it's inside the cone."""
        rho, s = self._limb(phi)
        u = _combine((math.cos(phi), self.xhat), (math.sin(phi), self.yhat))
        return _combine((rho, u), (s, self.zhat))

    def limb_margin(self, phi):
        """How far (equatorial radii, on the fundamental plane) the limb point in direction
        phi lies outside the cone; negative when inside."""
        rho, s = self._limb(phi)
        xi, eta = rho * math.cos(phi), rho * math.sin(phi)
        return math.hypot(xi - self.x, eta - self.y) - abs(self.l - s * self.tan_f)

    def _limb(self, phi):
        """(rho, s): the limb point in direction phi is rho * u + s * zhat."""
        u = _combine((math.cos(phi), self.xhat), (math.sin(phi), self.yhat))
        umz = _dot(u, self._mz)
        denom = umz * umz - self._zmz * _dot(u, _m(u))
        rho = math.sqrt(-self._zmz / denom)
        return rho, -rho * umz / self._zmz

    def limb_window(self):
        """Range of limb directions phi that can be inside the cone."""
        r = math.hypot(self.x, self.y)
        if r < 1e-9:
            return 0.0, TWO_PI
        half = min(math.pi, math.asin(min(1.0, (abs(self.l) + 0.05) / r)) + 0.05)
        phi = math.atan2(self.y, self.x)
        return phi - half, phi + half

    def touches_earth(self):
        """Whether any of the shadow falls on the sunlit Earth."""
        if self.cone_point(0.0) is not None:
            return True
        # Otherwise any shadow on the Earth crosses the limb: minimize the limb margin
        lo, hi = self.limb_window()
        n = 90
        best = min(range(n + 1), key=lambda i: self.limb_margin(lo + (hi - lo) * i / n))
        a, b = lo + (hi - lo) * (best - 1) / n, lo + (hi - lo) * (best + 1) / n
        for _ in range(50):  # golden-section search for the minimum
            m1, m2 = a + (b - a) * 0.382, a + (b - a) * 0.618
            if self.limb_margin(m1) > self.limb_margin(m2):
                a = m1
            else:
                b = m2
        return self.limb_margin((a + b) / 2) <= 0

    def limb_point(self, phi):
        """ECEF point of the Earth's limb (as seen along the axis) in fundamental-plane
        direction phi, if it lies inside the cone; otherwise None."""
        if self.limb_margin(phi) > 0:
            return None
        return self.limb_point_unchecked(phi)

    def axis_point(self):
        origin = _combine((self.x, self.xhat), (self.y, self.yhat))
        disc, s = _intersect(origin, self.zhat)
        if disc < 0:
            return None
        return _combine((1.0, origin), (s, self.zhat))

    def plane(self, p):
        return _dot(p, self.xhat), _dot(p, self.yhat)


def _km(p, q):
    return math.dist(p, q) * _A_KM


def _trace(f, p0=0.0, p1=TWO_PI, closed=True, n0=180, max_gap_km=5.0, min_dparam=1e-9):
    """Trace the valid part of the curve param -> f(param) (ECEF point or None) for param in
    [p0, p1) (closed: wrapping around), refining where consecutive points are far apart and
    bisecting each valid/invalid transition.

    Returns (sorted [(param, point), ...] of valid points; whether any initial sample was
    invalid).
    """
    params = [p0 + (p1 - p0) * i / (n0 if closed else n0 - 1) for i in range(n0)]
    samples = [(p, f(p)) for p in params]
    any_invalid = any(a is None for _, a in samples)
    out = []
    for i, (pa, a) in enumerate(samples):
        if a is not None:
            out.append((pa, a))
        if not closed and i == n0 - 1:
            break
        pb, b = samples[(i + 1) % n0]
        if pb <= pa:
            pb += p1 - p0
        stack = [(pa, a, pb, b)]
        while stack:
            pa_, a_, pb_, b_ = stack.pop()
            if pb_ - pa_ < min_dparam:
                continue
            if a_ is not None and b_ is not None:
                if _km(a_, b_) <= max_gap_km:
                    continue
                pm = (pa_ + pb_) / 2
                m = f(pm)
                if m is not None:
                    out.append((pm, m))
                stack += [(pa_, a_, pm, m), (pm, m, pb_, b_)]
            elif (a_ is None) != (b_ is None):
                # Bisect for the transition; keep the last valid point (a corner)
                lo, hi, valid = (pa_, pb_, a_) if a_ is not None else (pb_, pa_, b_)
                for _ in range(60):
                    if abs(hi - lo) < min_dparam:
                        break
                    mid = (lo + hi) / 2
                    m = f(mid)
                    if m is not None:
                        lo, valid = mid, m
                    else:
                        hi = mid
                out.append((lo, valid))
                # Refine between the original valid end and the corner
                if a_ is not None:
                    stack.append((pa_, a_, lo, valid))
                else:
                    stack.append((lo, valid, pb_, b_))
    if closed:
        out = [((p - p0) % (p1 - p0) + p0, a) for p, a in out]
    out.sort(key=lambda pa: pa[0])
    return out, any_invalid


def _contiguous(arc, period):
    """Order traced (param, point) samples of a closed curve along their arc, which may wrap
    through 0: start just after the largest gap in parameter and unwrap so params increase."""
    if len(arc) < 2:
        return list(arc)
    gaps = [((arc[(i + 1) % len(arc)][0] - arc[i][0]) % period, i) for i in range(len(arc))]
    _, i = max(gaps)
    ordered = arc[i + 1:] + arc[:i + 1]
    out = [ordered[0]]
    for q, a in ordered[1:]:
        while q < out[-1][0]:
            q += period
        out.append((q, a))
    return out


def _corner_directions(snap, cone_arc):
    """Limb directions (fundamental-plane angles) of corner B and corner A, unwrapped so the
    short way from B to A is increasing. The limb arc inside the cone runs between them."""
    def direction(p):
        x, y = snap.plane(p)
        return math.atan2(y, x)
    phi_b, phi_a = direction(cone_arc[-1][1]), direction(cone_arc[0][1])
    phi_a = phi_b + (phi_a - phi_b + math.pi) % TWO_PI - math.pi
    return (phi_b, phi_a) if phi_a >= phi_b else (phi_a, phi_b)


def _boundary_arcs(elements, utc, cone=UMBRA):
    """(snap, cone_arc, limb_arc) of the shadow at utc, or None if it's not on the Earth.

    cone_arc is the ordered list of (generator angle, ECEF point) where cone generators meet
    the sunlit Earth, with increasing (unwrapped) angles. limb_arc is None while the whole
    cone lands on the sunlit side; otherwise the cone arc runs from corner A to corner B
    (where it meets the limb) and limb_arc is the ordered list of ECEF limb points inside
    the cone from corner B back to corner A (possibly empty for a tiny shadow).
    """
    snap = ShadowSnapshot(elements, utc, cone)
    cone, some_miss = _trace(snap.cone_point)
    if not cone:
        return None
    if not some_miss:
        return snap, cone, None
    # Some generators miss the sunlit Earth, so the limb bounds part of the shadow. Join the
    # cone arc (in generator order) and the limb arc between the corners (in direction
    # order). (Sorting all points by angle on the fundamental plane doesn't work: near the
    # limb the shadow's edge there isn't convex at the km scale.)
    cone_arc = _contiguous(cone, TWO_PI)
    limb, _ = _trace(snap.limb_point, *_corner_directions(snap, cone_arc), closed=False, n0=64)
    limb_arc = [a for _, a in limb]
    if len(limb_arc) > 1 and _km(cone_arc[-1][1], limb_arc[-1]) < _km(cone_arc[-1][1], limb_arc[0]):
        limb_arc.reverse()
    return snap, cone_arc, limb_arc


def _dedupe(points, closed=True):
    out = []
    for p in points:  # drop exact/near duplicates (e.g. corners found from both curves)
        if not out or _km(p, out[-1]) > 1e-3:
            out.append(p)
    if closed and len(out) > 1 and _km(out[0], out[-1]) <= 1e-3:
        out.pop()
    return out


def shadow_boundary(elements, utc, cone=UMBRA):
    """Dense ordered boundary of the shadow on the Earth as (ECEF points in equatorial radii,
    centroid on the fundamental plane, ShadowSnapshot), or None if the shadow doesn't touch
    the Earth."""
    arcs = _boundary_arcs(elements, utc, cone)
    if arcs is None:
        return None
    snap, cone_arc, limb_arc = arcs
    points = _dedupe([a for _, a in cone_arc] + (limb_arc or []))
    planar = [snap.plane(p) for p in points]
    cx = sum(p[0] for p in planar) / len(planar)
    cy = sum(p[1] for p in planar) / len(planar)
    return points, (cx, cy), snap


# How shadow_outline spreads vertices around a partial shadow: fractions allotted by turning
# angle (sliver tips, corners), by sqrt(length * turning) (roughly equalizes chord error on
# curves) and by ground length (covers long, nearly straight stretches)
WEIGHT_BLEND = (0.25, 0.5, 0.25)


def _turning(points, i):
    n = len(points)
    a = [points[i][k] - points[i - 1][k] for k in range(3)]
    b = [points[(i + 1) % n][k] - points[i][k] for k in range(3)]
    na, nb = math.sqrt(_dot(a, a)), math.sqrt(_dot(b, b))
    if na == 0 or nb == 0:
        return 0.0
    return math.acos(max(-1.0, min(1.0, _dot(a, b) / (na * nb))))


def _precise_corners(snap, cone_arc):
    """Precise corners of a partial shadow as ((qa, phi_a, point_a), (qb, phi_b, point_b)).

    The traced corners come from bisecting generator angle, but near a corner the ground
    point moves like sqrt(angle), so their positions are only good to ~0.1 km, which makes
    the outline jitter. Each corner is instead a simple root of the limb's margin in limb
    direction, where the limb is smooth; its generator angle then follows from its position.
    Returns None if the limb arc is too small to resolve (a nearly pointlike shadow).
    """
    lo, hi = _corner_directions(snap, cone_arc)
    mid = (lo + hi) / 2
    if snap.limb_margin(mid) > 0:
        return None

    def root(outside, inside):
        while snap.limb_margin(outside) <= 0:  # step out until actually outside
            outside += outside - inside
        for _ in range(80):
            m = (outside + inside) / 2
            if snap.limb_margin(m) > 0:
                outside = m
            else:
                inside = m
        return inside

    width = max(hi - lo, 1e-9)
    phis = (root(lo - width * 0.01 - 1e-9, mid), root(hi + width * 0.01 + 1e-9, mid))
    corners = []
    for phi in phis:
        p = snap.limb_point_unchecked(phi)
        xi, eta = snap.plane(p)
        q = math.atan2(eta - snap.y, xi - snap.x)
        if snap.l - _dot(p, snap.zhat) * snap.tan_f < 0:  # negative radius: opposite side
            q += math.pi
        corners.append((q, phi, p))
    # Match to the traced corners A (start of the cone arc) and B (end), unwrapping angles
    qa_trace, qb_trace = cone_arc[0][0], cone_arc[-1][0]
    if _km(corners[0][2], cone_arc[0][1]) > _km(corners[1][2], cone_arc[0][1]):
        corners.reverse()

    def unwrap(q, near):
        return near + (q - near + math.pi) % TWO_PI - math.pi

    (qa, pa_, a), (qb, pb_, b) = corners
    return (unwrap(qa, qa_trace), pa_, a), (unwrap(qb, qb_trace), pb_, b)


def _partial_loop(snap, cone_arc, cone_grid=1024, limb_grid=256):
    """Closed loop of ECEF points for a shadow partly off the limb, starting at corner A,
    running along the cone to corner B, then back along the limb.

    The points are evaluated at parameters that vary smoothly with time (between precise
    corners: Chebyshev-spaced in generator angle so they're dense near the corners where
    the ground stretches; uniform in limb direction), and none are skipped, so measures
    derived from them, like turning angles, also vary smoothly.
    """
    corners = _precise_corners(snap, cone_arc)
    if corners is None:
        (qa, a), (qb, b) = cone_arc[0], cone_arc[-1]
        lo, hi = _corner_directions(snap, cone_arc)
        phi_a, phi_b = (lo, hi) if _km(snap.limb_point_unchecked(lo), a) < _km(snap.limb_point_unchecked(hi), a) else (hi, lo)
    else:
        (qa, phi_a, a), (qb, phi_b, b) = corners
    cone = [a]
    for k in range(1, cone_grid):
        cone.append(snap.cone_point_unchecked(qa + (qb - qa) * (1 - math.cos(math.pi * k / cone_grid)) / 2))
    cone.append(b)
    limb = [snap.limb_point_unchecked(phi_b + (phi_a - phi_b) * k / limb_grid) for k in range(1, limb_grid)]
    return cone + limb


def _place(points, measure, targets):
    """Points at the given targets of a cumulative measure along the polyline points."""
    out, j = [], 0
    for target in targets:
        while j < len(points) - 2 and measure[j + 1] < target:
            j += 1
        span = measure[j + 1] - measure[j]
        f = (target - measure[j]) / span if span else 0.0
        a, b = points[j], points[j + 1]
        out.append([a[c] + f * (b[c] - a[c]) for c in range(3)])
    return out


def shadow_outline(elements, utc, n_vertices, cone=UMBRA):
    """The shadow outline as n_vertices (lon, lat) points, or None.

    Vertices are placed so that each moves continuously over time:

    * While the whole cone lands on the sunlit Earth (most of an eclipse), vertex i is where
      the generator at angle 2 pi i / n meets the Earth.
    * While part of the shadow hangs off the limb, vertex 0 sits exactly on a corner where
      the cone meets the limb, and the rest are spread evenly around the loop by a blend of
      turning angle, sqrt(length * turning) and length (see WEIGHT_BLEND), which crowds
      them at the corners and at the tight far tip of a shadow stretched by a low Sun.

    The switch between the two placements, when the shadow comes fully onto (or starts to
    leave) the sunlit Earth, reorders the vertices; that happens once at each end.
    """
    arcs = _boundary_arcs(elements, utc, cone)
    if arcs is None:
        return None
    snap, cone_arc, limb_arc = arcs
    if limb_arc is None:
        points = [snap.cone_point(TWO_PI * i / n_vertices) for i in range(n_vertices)]
        if all(p is not None for p in points):
            return [ecef_to_geodetic(p) for p in points]
        # Vanishingly rare (a miss between trace samples): treat as partial
        cone_arc = _contiguous([(TWO_PI * i / n_vertices, p) for i, p in enumerate(points) if p is not None], TWO_PI)
    loop = _partial_loop(snap, cone_arc)
    m = len(loop)
    if m < 3:
        return [ecef_to_geodetic(loop[0])] * n_vertices

    seg = [_km(loop[i], loop[(i + 1) % m]) for i in range(m)]
    turns = [_turning(loop, i) for i in range(m)]
    seg_turn = [(turns[i] + turns[(i + 1) % m]) / 2 for i in range(m)]
    measures = (seg_turn, [math.sqrt(seg[i] * seg_turn[i]) for i in range(m)], seg)
    totals = [sum(x) or 1.0 for x in measures]
    weights = [sum(w * x[i] / t for w, x, t in zip(WEIGHT_BLEND, measures, totals)) for i in range(m)]
    total = sum(weights) or 1.0
    cumulative = [0.0]
    for w in weights:
        cumulative.append(cumulative[-1] + w / total)
    closed = loop + [loop[0]]

    # Evenly spaced in the blended measure, starting from corner A. (Pinning a vertex on
    # corner B too would need an integer split of vertices between the two arcs, and that
    # split flickers back and forth when the arcs' shares are near a rounding boundary.)
    targets = [k / n_vertices for k in range(n_vertices)]
    return [ecef_to_geodetic(p) for p in _place(closed, cumulative, targets)]


def axis_point(elements, utc):
    """(lon, lat) where the shadow axis meets the Earth, or None if it misses."""
    p = ShadowSnapshot(elements, utc).axis_point()
    return None if p is None else ecef_to_geodetic(p)


def _interval(predicate, start, end, step_seconds=10, precision_seconds=0.001):
    """(first, last) times in [start, end] where predicate holds, located by a coarse scan
    and refined by bisection, or None."""
    step = datetime.timedelta(seconds=step_seconds)

    def refine(a, b):  # predicate(a) != predicate(b)
        ha = predicate(a)
        while (b - a).total_seconds() > precision_seconds:
            m = a + (b - a) / 2
            if predicate(m) == ha:
                a = m
            else:
                b = m
        return a if ha else b

    t, first, last = start, None, None
    prev = predicate(t)
    if prev:
        first = start
    while t < end:
        nxt = min(t + step, end)
        h = predicate(nxt)
        if h != prev:
            edge = refine(t, nxt)
            if h and first is None:
                first = edge
            if not h:
                last = edge
        prev, t = h, nxt
    if first is None:
        return None
    return first, last or end


def central_interval(elements):
    """UTC (start, end) during which the shadow axis meets the Earth."""
    return _interval(lambda t: axis_point(elements, t) is not None, *elements.valid_utc())


# How far past their validity period the polynomial elements may be evaluated, for shadows
# still on the Earth at either end of it. NASA fits each eclipse's elements over 6 hours,
# which can fall a few minutes short of the penumbra's first/last contact (e.g. 2027-02-06);
# extrapolated, the polynomials stay good to seconds there (2017-08-21's last penumbral
# contact, 5.5 minutes past validity, comes out 5 s from NASA's).
MAX_EXTRAPOLATION = datetime.timedelta(minutes=15)


def shadow_interval(elements, cone=UMBRA):
    """UTC (start, end) during which any of the shadow touches the Earth."""
    def touches(t):
        return ShadowSnapshot(elements, t, cone).touches_earth()
    start, end = elements.valid_utc()
    if touches(start):
        start -= MAX_EXTRAPOLATION
    if touches(end):
        end += MAX_EXTRAPOLATION
    return _interval(touches, start, end)


def _isotime(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _ecef_km(lon, lat):
    """Spherical ECEF approximation in km, adequate for measuring interpolation error."""
    lo, la = math.radians(lon), math.radians(lat)
    return (_A_KM * math.cos(la) * math.cos(lo), _A_KM * math.cos(la) * math.sin(lo), _A_KM * math.sin(la))


def adaptive_samples(elements, start, end, n_vertices, step_seconds=60, tolerance_km=0.5,
                     min_step_seconds=0.01, cone=UMBRA):
    """Sample the outline over [start, end] so that linearly interpolating every vertex
    between consecutive samples stays within tolerance_km of the true outline vertices
    (checked at each interval's midpoint).

    Mid-track a coarse step suffices, but near first/last contact the shadow changes shape
    quickly, so those intervals get subdivided down to fractions of a second.

    Returns [(utc, [(lon, lat), ...]), ...] in time order.
    """
    def sample(t):
        return t, shadow_outline(elements, t, n_vertices, cone)

    def error_km(a, b, mid):
        f = (mid[0] - a[0]) / (b[0] - a[0])
        worst = 0.0
        for pa, pb, pm in zip(a[1], b[1], mid[1]):
            ea, eb, em = _ecef_km(*pa), _ecef_km(*pb), _ecef_km(*pm)
            worst = max(worst, math.dist([ea[i] + f * (eb[i] - ea[i]) for i in range(3)], em))
        return worst

    def refine(a, b):
        mid = sample(a[0] + (b[0] - a[0]) / 2)
        if (b[0] - a[0]).total_seconds() <= min_step_seconds or error_km(a, b, mid) <= tolerance_km:
            return [a]
        return refine(a, mid) + refine(mid, b)

    # Coarse grid on whole multiples of the step, plus the exact start and end
    grid = [start]
    t = start.replace(second=0, microsecond=0) + datetime.timedelta(minutes=1)
    while t < end:
        if t > start:
            grid.append(t)
        t += datetime.timedelta(seconds=step_seconds)
    grid.append(end)

    coarse = [sample(t) for t in grid]
    samples = []
    for a, b in zip(coarse, coarse[1:]):
        samples += refine(a, b)
    return samples + [coarse[-1]]


def shadow_window(elements, cone=UMBRA):
    """The UTC (start, end) interval the umbral (or penumbral) shadow is shown, or None if it
    misses Earth.

    Cheap compared to generating the shadow, so track CZML can cover it in its clock without
    generating the shadow.
    """
    interval = shadow_interval(elements, cone)
    if interval is None:
        return None
    # Start/end just inside first/last contact, where the shadow is a sliver rather than a point
    inset = datetime.timedelta(milliseconds=50)
    start, end = interval[0] + inset, interval[1] - inset
    while shadow_boundary(elements, start, cone) is None:
        start += inset
    while shadow_boundary(elements, end, cone) is None:
        end -= inset
    return start, end


# Limits of a shadow's path
# -------------------------
# A shadow's northern and southern limits are the envelope of its moving edge: the points
# the edge reaches but never passes. At any instant they're the points of the edge that are
# moving along it rather than across it, i.e. where the edge stops advancing over the ground.
# For a ground point p on the edge at time t, how far p lies outside the shadow (margin())
# is momentarily 0 and, at a limit point, stationary: it's growing on one side of the limit
# point (the edge receding from the ground there) and shrinking on the other. So the limit
# points are the roots, around the edge, of the change in margin from just before t to just
# after.

# Half the time step over which the edge's motion is measured (seconds)
LIMIT_DT = datetime.timedelta(seconds=1)
# Generator angles scanned around the edge for limit points, before refining each by bisection
LIMIT_SCAN = 360


def _margin(snap, p):
    """How far (equatorial radii, on the fundamental plane) ECEF point p lies outside the
    shadow cone at snap's instant; negative when inside."""
    xi, eta = snap.plane(p)
    return math.hypot(xi - snap.x, eta - snap.y) - abs(snap.l - _dot(p, snap.zhat) * snap.tan_f)


def limit_points(elements, utc, cone=PENUMBRA):
    """The shadow's limit points at an instant, as {"north": (lon, lat) or None, "south": ...}.

    North and south are the edge's left and right sides as the shadow moves across the
    fundamental plane (eastward, so left is north). Either may be missing: off the sunlit
    Earth, or beyond a pole the shadow covers.
    """
    snap = ShadowSnapshot(elements, utc, cone)
    before = ShadowSnapshot(elements, utc - LIMIT_DT, cone)
    after = ShadowSnapshot(elements, utc + LIMIT_DT, cone)
    wx, wy = after.x - before.x, after.y - before.y  # the shadow's motion

    def change(q):
        p = snap.cone_point(q)
        return None if p is None else _margin(after, p) - _margin(before, p)

    scan = [(q, change(q)) for q in (TWO_PI * i / LIMIT_SCAN for i in range(LIMIT_SCAN + 1))]
    # Where part of the edge is off the sunlit Earth, add the last sunlit points at either
    # end of it: near sunrise/sunset a limit point can lie between them and the scan's
    # nearest sunlit samples
    samples = list(scan)
    for (qa, a), (qb, b) in zip(scan, scan[1:]):
        if (a is None) == (b is None):
            continue
        lo, hi = (qa, qb) if a is not None else (qb, qa)  # sunlit, off
        for _ in range(40):
            mid = (lo + hi) / 2
            if change(mid) is None:
                hi = mid
            else:
                lo = mid
        samples.append((lo, change(lo)))
    samples.sort(key=lambda qv: qv[0])
    found = {"north": None, "south": None}
    for (qa, a), (qb, b) in zip(samples, samples[1:]):
        if a is None or b is None or (a > 0) == (b > 0):
            continue
        for _ in range(50):
            qm = (qa + qb) / 2
            m = change(qm)
            if m is None:
                break
            if (m > 0) == (a > 0):
                qa, a = qm, m
            else:
                qb = qm
        q = (qa + qb) / 2
        p = snap.cone_point(q)
        if p is None:
            continue
        # Which side of the shadow's track the point is on, from where it is relative to the
        # shadow's center (not from q: past the cone's apex, as the umbra of a total eclipse
        # is at the Earth, generators come through from the opposite side)
        xi, eta = snap.plane(p)
        side = "north" if wx * (eta - snap.y) - wy * (xi - snap.x) > 0 else "south"
        if found[side] is None:
            found[side] = ecef_to_geodetic(p)
    return found


# How sharply (degrees) a limit may turn before it's taken for a spur (see _despur)
SPUR_TURN = 150


def _despur(line):
    """A limit line without its spurs. Near where a limit meets sunrise or sunset, the
    shadow's edge has two points moving along it on the same side, on two branches that
    meet in a cusp; limit_points finds one or the other, so the line can jump to the other
    branch and run back along it to the cusp: out and back, a spur. Dropping each point the
    line turns back sharply at (until there are none) leaves it running to the cusp."""
    line = list(line)
    while True:
        vectors = [_ecef_km(*p) for p in line]
        for i in range(1, len(line) - 1):
            a = [vectors[i][k] - vectors[i - 1][k] for k in range(3)]
            b = [vectors[i + 1][k] - vectors[i][k] for k in range(3)]
            length = math.sqrt(sum(x * x for x in a) * sum(x * x for x in b))
            if length and sum(x * y for x, y in zip(a, b)) / length < math.cos(math.radians(SPUR_TURN)):
                del line[i]
                break
        else:
            return line


def shadow_limits(elements, cone=PENUMBRA, step_seconds=30, max_gap_km=50.0, min_step_seconds=0.5):
    """The shadow's northern and southern limits over the whole time it's on the Earth, as
    {"north": [line, ...], "south": [line, ...]}, each line a list of (lon, lat) in time
    order (but for spurs, removed: see _despur); a limit that comes and goes is split into
    several lines. Sampled every
    step_seconds, and more finely wherever consecutive points are over max_gap_km apart.
    Empty lists if the shadow misses the Earth.
    """
    window = shadow_window(elements, cone)
    if window is None:
        return {"north": [], "south": []}
    start, end = window

    def sample(t):
        return t, limit_points(elements, t, cone)

    def gap_km(a, b, side):
        pa, pb = a[1][side], b[1][side]
        return math.dist(_ecef_km(*pa), _ecef_km(*pb)) if pa and pb else 0.0

    def refine(a, b):
        if (b[0] - a[0]).total_seconds() <= min_step_seconds:
            return [a]
        if max(gap_km(a, b, "north"), gap_km(a, b, "south")) <= max_gap_km and \
                all((a[1][side] is None) == (b[1][side] is None) for side in ("north", "south")):
            return [a]
        mid = sample(a[0] + (b[0] - a[0]) / 2)
        return refine(a, mid) + refine(mid, b)

    times = [start]
    while times[-1] + datetime.timedelta(seconds=step_seconds) < end:
        times.append(times[-1] + datetime.timedelta(seconds=step_seconds))
    times.append(end)
    coarse = [sample(t) for t in times]
    samples = []
    for a, b in zip(coarse, coarse[1:]):
        samples += refine(a, b)
    samples.append(coarse[-1])

    limits = {}
    for side in ("north", "south"):
        lines, line = [], []
        for _t, points in samples:
            if points[side] is None:
                if len(line) > 1:
                    lines.append(line)
                line = []
            else:
                line.append(points[side])
        if len(line) > 1:
            lines.append(line)
        limits[side] = [_despur(line) for line in lines]
    return limits


# The umbral track's lines, modeled: NASA's path tables only cover the times the whole of the
# umbra is on the Earth, so a track drawn from them stops short of its ends, cut off
# straight. The model's limits run on to where they meet sunrise or sunset, and so does its
# central line, between them; together they bound the whole track (see umbral_track_lines).
UMBRAL_TRACK_TOLERANCE = 0.01  # how far simplified lines may stray (degrees; ~1 km)
UMBRAL_TRACK_STEP_SECONDS = 30  # how often the central line is sampled (then simplified)
# Where a hybrid eclipse turns from annular to total (or back), its track narrows to nothing,
# and its limits break off there: pieces of a limit this close (km) are one line
UMBRAL_TRACK_JOIN_KM = 10


def _surface_km(p, q):
    return math.dist(_ecef_km(*p), _ecef_km(*q))


def _joined(lines):
    """A limit's lines, consecutive ones that meet (see UMBRAL_TRACK_JOIN_KM) joined"""
    joined = []
    for line in lines:
        if joined and _surface_km(joined[-1][-1], line[0]) <= UMBRAL_TRACK_JOIN_KM:
            joined[-1] = joined[-1] + line
        else:
            joined.append(list(line))
    return joined


def umbral_track_lines(elements, tolerance=UMBRAL_TRACK_TOLERANCE):
    """The umbral (or antumbral) track's northern limit, central line and southern limit,
    from the model, each a list of (lon, lat) in time order, simplified to within tolerance
    degrees: {"north": [...], "central": [...], "south": [...]}, or None where the model
    doesn't give one whole track (a limit missing or broken, as where the umbra covers a
    pole, or no central line), for the track to keep NASA's lines. (A hybrid eclipse's
    limits meet where it turns between annular and total: there they're joined.)

    At each end, the three lines end on the sunrise (or sunset) line, the central one between
    the others, so north, the central line's end, south (back), and the central line's start
    outline the whole track."""
    limits = {side: _joined(lines) for side, lines in shadow_limits(elements, UMBRA).items()}
    window = shadow_window(elements, UMBRA)
    interval = window and _interval(lambda t: axis_point(elements, t) is not None, *window)
    if interval is None or len(limits["north"]) != 1 or len(limits["south"]) != 1:
        return None
    start, end = interval
    n = max(2, math.ceil((end - start).total_seconds() / UMBRAL_TRACK_STEP_SECONDS))
    central = [p for p in (axis_point(elements, start + (end - start) * i / n) for i in range(n + 1)) if p]
    north, south = limits["north"][0], limits["south"][0]
    if len(central) < 2:
        return None
    # The central line ends between the limits' ends (as nearly as a cap's curve allows)
    for i in (0, -1):
        across = _surface_km(north[i], south[i])
        if _surface_km(north[i], central[i]) + _surface_km(central[i], south[i]) > 2 * across + 100:
            return None
    return {side: simplify(line, tolerance) for side, line in
            (("north", north), ("central", central), ("south", south))}


# The penumbral track's lines: the limits of every PENUMBRAL_TRACK_STEP of eclipse magnitude
# (in percent), from the penumbra's outer edge (0) up to where the umbra takes over. The site
# shows every line, or every 2nd or 4th, as the camera's distance allows them room.
PENUMBRAL_TRACK_STEP = 5
# How far the lines may stray from the true limits when simplified (degrees; ~1 km)
PENUMBRAL_TRACK_TOLERANCE = 0.01


def umbral_edge_magnitude(elements):
    """The least magnitude, by the penumbra's measure (see Cone), at the umbra's edge while
    the umbra is on the Earth: 1 for a total eclipse, and less for an annular one, whose
    annulus leaves some of the Sun uncovered. Lines of greater magnitude would fall inside
    the umbral track, where the penumbra's measure doesn't hold."""
    window = shadow_window(elements, UMBRA)
    if window is None:
        return 1.0
    start, end = window
    least, t = 1.0, start
    while t <= end:
        v = elements.at(t)
        l1, l2 = v["l1"], v["l2"]
        least = min(least, (l1 - abs(l2)) / (l1 + l2))
        t += datetime.timedelta(minutes=1)
    return least


def penumbral_magnitudes(elements, step=PENUMBRAL_TRACK_STEP):
    """The eclipse magnitudes (percent) of the penumbral track's lines and the penumbral
    shadow's polygons: every step percent from the penumbra's outer edge (0) up to, but not
    reaching, the umbra's edge (see umbral_edge_magnitude)."""
    edge = umbral_edge_magnitude(elements)
    return [percent for percent in range(0, 100, step) if percent / 100 < edge]


def penumbral_step_km(elements, step=PENUMBRAL_TRACK_STEP):
    """How far apart step percent of magnitude is across the penumbra at greatest eclipse (km,
    on the fundamental plane, so at least that far on the ground), for the site to choose
    how many lines and polygons to show at a given camera distance."""
    v = elements.at(elements.greatest_eclipse_ut)
    return round(step / 100 * (v["l1"] + v["l2"]) * _A_KM, 1)


def _map_magnitudes(fn, elements, percents, *args):
    """[fn(elements, percent, *args) for each percent], computed in parallel, one process per
    CPU: each magnitude's contour is independent, and slow (tens of seconds) on its own. fn
    must be a module-level function, so the worker processes can find it."""
    workers = min(len(percents), os.cpu_count() or 1)
    if workers <= 1:
        return [fn(elements, percent, *args) for percent in percents]
    with concurrent.futures.ProcessPoolExecutor(workers) as pool:
        return list(pool.map(fn, *zip(*[(elements, percent, *args) for percent in percents])))


def _penumbral_limits(elements, percent):
    return shadow_limits(elements, Cone(percent / 100))


def penumbral_track_czml(iso, elements, step=PENUMBRAL_TRACK_STEP, rgba=PENUMBRAL_TRACK_LIMIT_RGBA,
                         tolerance=PENUMBRAL_TRACK_TOLERANCE):
    """The penumbral track as a CZML document (a list of packets; no clock), or None if it has
    no lines: the northern and southern limits (see shadow_limits) of every step percent of
    eclipse magnitude below the umbra's edge (see umbral_edge_magnitude), from the penumbra's
    outer edge (0%) in. Drawn like the umbral track's limits: polylines clamped to the
    ground, with ids penumbral_track_m<percent>_<side>_line_<iso>, plus _<n> from the second
    line on, where a limit is split.

    Each line's properties give its magnitude (percent) and stepKm, how far apart the lines
    are (on the fundamental plane, so at least that far on the ground), for the site to
    choose how many to show at a given camera distance.
    """
    step_km = penumbral_step_km(elements, step)
    packets = [{"id": "document", "version": CZML_VERSION, "name": "EclipseTracks.org %s penumbral track" % iso}]
    percents = penumbral_magnitudes(elements, step)
    for percent, limits in zip(percents, _map_magnitudes(_penumbral_limits, elements, percents)):
        for side in ("north", "south"):
            for n, line in enumerate(limits[side]):
                degrees = []
                for lon, lat in simplify(line, tolerance):
                    degrees += [round(lon, 4), round(lat, 4), 0.0]
                packets.append({
                    "id": "penumbral_track_m%02d_%s_line_%s%s" % (percent, side, iso, "_%d" % (n + 1) if n else ""),
                    "name": "Eclipse magnitude %d%% (%s limit)" % (percent, side),
                    "properties": {"magnitude": percent, "stepKm": step_km},
                    "polyline": {
                        "show": True,
                        "clampToGround": True,
                        "width": 2,
                        "material": {"solidColor": {"color": {"rgba": list(rgba)}}},
                        "positions": {"cartographicDegrees": degrees},
                    },
                })
    return packets if len(packets) > 1 else None


# Compact encoding of a polygon whose vertices are sampled over time ("sampled polygon"),
# expanded into CZML in the browser by src/lib/sampled_polygon.js. Plain CZML repeats every
# sample's time for each vertex and carries a height that's always 0; this stores the times
# once and each vertex's longitudes/latitudes as integer deltas, about a third of the size
# (and compressing better). Lossless relative to the CZML it replaces: times are kept to the
# millisecond and coordinates to 1e-4 degrees (~11 m; the penumbra's to 1e-3, ~110 m).
SAMPLED_POLYGON_FORMAT = "eclipsetracks.sampled_polygon"
# Version 1 is a single polygon, with its fields at the top level. Version 2 is a document
# with a name and a list of polygons, each with the same fields as version 1 (plus an
# optional name for the polygon itself). Any polygon may also have a granularity (radians).
SAMPLED_POLYGON_VERSIONS = (1, 2)
TIME_SCALE = 1000  # integer times are milliseconds after the epoch
COORD_SCALE = 10000  # integer coordinates are 1e-4 degrees


def _deltas(values):
    return [b - a for a, b in zip([0] + values, values)]


def _undeltas(deltas):
    out, total = [], 0
    for d in deltas:
        total += d
        out.append(total)
    return out


# Interpolation tolerance by shadow. The penumbra is ~7000 km across, where 48 vertices
# already put the outline up to ~10 km from the true boundary, and its edge is faint, so
# a coarser tolerance than the umbra's suffices (and makes its file about half the size).
UMBRAL_TOLERANCE_KM = 0.5
PENUMBRAL_TOLERANCE_KM = 5.0
# Coordinate precision by shadow: the umbra's 1e-4 degrees (~11 m); the penumbra's 1e-3
# (~110 m), still a fiftieth of its tolerance
PENUMBRAL_COORD_SCALE = 1000

# Triangle size Cesium tessellates the penumbral polygons into (radians; its default is 1
# degree). Moving polygons are re-tessellated every frame and the penumbra is huge, so
# coarser triangles matter for frame rate; edges between vertices are still subdivided at
# this spacing, so the outline stays smooth.
PENUMBRAL_GRANULARITY = math.radians(3)


def _decimate(samples, tolerance_km):
    """The samples (see adaptive_samples) without those that interpolating between their
    neighbours already puts every vertex within tolerance_km of: going forward, each kept
    sample is followed by the furthest one that every sample in between is within
    tolerance_km of the straight line to (each vertex, in time, as Cesium interpolates).
    Mid-track the shadow moves so steadily that most of the 60 second grid can go."""
    points = [[_ecef_km(*p) for p in outline] for _, outline in samples]
    seconds = [(t - samples[0][0]).total_seconds() for t, _ in samples]

    def fits(a, b):
        for k in range(a + 1, b):
            f = (seconds[k] - seconds[a]) / (seconds[b] - seconds[a])
            for pa, pb, pk in zip(points[a], points[b], points[k]):
                if math.dist([pa[i] + f * (pb[i] - pa[i]) for i in range(3)], pk) > tolerance_km:
                    return False
        return True

    kept, a = [0], 0
    while a < len(samples) - 1:
        b = a + 1
        while b + 1 < len(samples) and fits(a, b + 1):
            b += 1
        kept.append(b)
        a = b
    return [samples[k] for k in kept]


def _sampled_polygon(elements, cone, n_vertices, tolerance_km, coord_scale=COORD_SCALE):
    """The fields of one polygon of a compact sampled polygon for the shadow of cone (see
    below), with coordinates in 1/coord_scale degrees, and the UTC (start, end) interval
    it's shown; (None, None) if it misses Earth."""
    window = shadow_window(elements, cone)
    if window is None:
        return None, None
    start, end = window
    samples = adaptive_samples(elements, start, end, n_vertices, tolerance_km=tolerance_km, cone=cone)
    samples = _decimate(samples, tolerance_km)

    times = [round((t - start).total_seconds() * TIME_SCALE) for t, _ in samples]
    if any(b <= a for a, b in zip(times, times[1:])):
        raise ValueError("Shadow sample times are not strictly increasing at millisecond precision")
    lons = [[round(outline[i][0] * coord_scale) for _, outline in samples] for i in range(n_vertices)]
    lats = [[round(outline[i][1] * coord_scale) for _, outline in samples] for i in range(n_vertices)]
    return {
        "availability": "%s/%s" % (_isotime(start), _isotime(end)),
        "epoch": _isotime(start),
        "time_scale": TIME_SCALE,
        "coord_scale": coord_scale,
        "times": _deltas(times),
        "lon": [_deltas(v) for v in lons],
        "lat": [_deltas(v) for v in lats],
    }, (start, end)


def umbral_shadow_compact(iso, elements, n_vertices=48, tolerance_km=UMBRAL_TOLERANCE_KM,
                          rgba=UMBRAL_SHADOW_RGBA):
    """The umbral shadow as a compact sampled polygon (a JSON-serializable dict; version 1, a
    single polygon), and the UTC (start, end) interval it's shown (see shadow_window);
    (None, None) if it misses Earth.

    Expanded (see expand_sampled_polygon), each vertex is a position-only packet with
    time-sampled positions, and the polygon refers to those positions, so Cesium interpolates
    every vertex between samples. Samples are adaptive (see adaptive_samples) and
    interpolated linearly.
    """
    fields, window = _sampled_polygon(elements, UMBRA, n_vertices, tolerance_km)
    if fields is None:
        return None, None
    return {
        "format": SAMPLED_POLYGON_FORMAT,
        "version": 1,
        "id": "umbral_shadow_%s" % iso,
        "name": "EclipseTracks.org %s umbral shadow" % iso,
        "vertex_id": "umbral_shadow_vertex_{i}_%s" % iso,  # {i} is the 2+ digit vertex index
        "availability": fields["availability"],
        "epoch": fields["epoch"],
        "rgba": list(rgba),
        **fields,  # (keys already present keep their place)
    }, window


def _penumbral_contour(elements, percent, n_vertices, tolerance_km):
    return _sampled_polygon(elements, Cone(percent / 100), n_vertices, tolerance_km, PENUMBRAL_COORD_SCALE)


def penumbral_shadow_compact(iso, elements, step=PENUMBRAL_TRACK_STEP, n_vertices=48,
                             tolerance_km=PENUMBRAL_TOLERANCE_KM, rgba=PENUMBRAL_SHADOW_RGBA,
                             granularity=PENUMBRAL_GRANULARITY):
    """The penumbral shadow as a compact sampled polygon document (version 2, several
    polygons): one polygon per eclipse magnitude contour (see Cone) that reaches the Earth,
    at the same magnitudes as the penumbral track's lines (see penumbral_magnitudes), and the
    UTC (start, end) interval the outermost is shown; (None, None) if none does.

    The polygons are drawn one over another in the same translucent color, so the shading
    deepens toward the umbra in steps; like the track's lines, the site shows every polygon,
    or every 2nd or 4th, as the camera's distance allows (and sets their opacity to suit), so
    the document also gives stepKm (see penumbral_step_km).

    Magnitude 0 is the penumbra's outer edge; its polygon keeps the id penumbral_shadow_<iso>,
    and the contours inside it are penumbral_shadow_m<percent>_<iso>.
    """
    polygons, window = [], None
    percents = penumbral_magnitudes(elements, step)
    contours = _map_magnitudes(_penumbral_contour, elements, percents, n_vertices, tolerance_km)
    for percent, (fields, w) in zip(percents, contours):
        m = percent / 100
        if fields is None:
            continue
        kind = "penumbral_shadow" if m == 0 else "penumbral_shadow_m%02d" % round(m * 100)
        polygons.append({
            "id": "%s_%s" % (kind, iso),
            "name": ("Partial eclipse" if m == 0 else "Eclipse magnitude %d%%" % round(m * 100)),
            "vertex_id": "%s_vertex_{i}_%s" % (kind, iso),
            "rgba": list(rgba),
            "granularity": granularity,
            **fields,
        })
        window = w if window is None else (min(window[0], w[0]), max(window[1], w[1]))
    if not polygons:
        return None, None
    return {
        "format": SAMPLED_POLYGON_FORMAT,
        "version": 2,
        "name": "EclipseTracks.org %s penumbral shadow" % iso,
        "stepKm": penumbral_step_km(elements, step),
        "polygons": polygons,
    }, window


# Version 3 is a version 1 or 2 document packed into binary (written as .bin files): every
# number of the polygons' times, longitudes and latitudes is stored as how far it is from a
# prediction of it, which is mostly very near, as a variable-length integer, so most take a
# byte. The file is
#
#     b"ETSP", 3 (a byte), the header's length (4 bytes, little-endian), the header,
#     then the numbers
#
# where the header is a version 2 document as JSON (UTF-8) whose polygons have, in place of
# times, lon and lat, their numbers of samples and vertices ("samples", "vertices"). The
# numbers are, for each polygon in turn: its times (each the milliseconds since the one
# before, as in version 2), then every vertex's longitudes (vertex by vertex, each in time
# order), then every vertex's latitudes, each as its difference from its prediction (see
# _predict()), zigzag encoded (0, -1, 1, -2, ... as 0, 1, 2, 3, ...) and written 7 bits a
# byte, least significant first, with the top bit set on every byte but the last.
SAMPLED_POLYGON_MAGIC = b"ETSP"
PACKED_VERSION = 3


def _divide(a, b):
    """a / b rounded to the nearest integer (halves up), for b > 0, the same in Python and
    JavaScript (src/lib/sampled_polygon.js): integers there are exact in floating point at
    these sizes, and the quotient never so near an integer that floor rounds it wrong."""
    return (a + b // 2) // b


def _linear(values, times, k):
    """A vertex's coordinate at sample k, predicted from the two before it, moving on as
    it was (for the time since): its last value at k = 1, and 0 at k = 0."""
    if k == 0:
        return 0
    if k == 1:
        return values[0]
    return values[k - 1] + _divide((values[k - 1] - values[k - 2]) * (times[k] - times[k - 1]),
                                   times[k - 1] - times[k - 2])


def _predict(vertices, i, times, k):
    """Vertex i's coordinate at sample k (vertices: every vertex's values, those of the
    vertices before i in full, and of i up to k), predicted as moving on as it was, less
    as far off as that was for the vertex before it (neighbouring vertices move alike);
    at the first sample, the vertex before it's."""
    if k == 0:
        return vertices[i - 1][0] if i else 0
    prediction = _linear(vertices[i], times, k)
    if i:
        prediction += vertices[i - 1][k] - _linear(vertices[i - 1], times, k)
    return prediction


def _write_number(out, v):
    v = 2 * v if v >= 0 else -2 * v - 1
    while v >= 0x80:
        out.append((v & 0x7F) | 0x80)
        v >>= 7
    out.append(v)


def pack_sampled_polygon(compact):
    """A compact sampled polygon (version 1 or 2) packed as version 3 (bytes)."""
    if compact.get("format") != SAMPLED_POLYGON_FORMAT or compact.get("version") not in SAMPLED_POLYGON_VERSIONS:
        raise ValueError("Not a version 1 or 2 sampled polygon")
    if compact["version"] == 1:
        polygons = [{k: v for k, v in compact.items() if k not in ("format", "version", "name")}]
        header = {"format": SAMPLED_POLYGON_FORMAT, "version": PACKED_VERSION, "name": compact["name"]}
    else:
        polygons = compact["polygons"]
        header = {k: v for k, v in compact.items() if k != "polygons"}
        header["version"] = PACKED_VERSION
    body = bytearray()
    header["polygons"] = []
    for polygon in polygons:
        times = _undeltas(polygon["times"])
        header["polygons"].append({**{k: v for k, v in polygon.items() if k not in ("times", "lon", "lat")},
                                   "samples": len(times), "vertices": len(polygon["lon"])})
        for d in polygon["times"]:
            _write_number(body, d)
        for key in ("lon", "lat"):
            vertices = [_undeltas(v) for v in polygon[key]]
            for i, values in enumerate(vertices):
                for k, value in enumerate(values):
                    _write_number(body, value - _predict(vertices, i, times, k))
    head = json.dumps(header, separators=(",", ":")).encode()
    return SAMPLED_POLYGON_MAGIC + bytes([PACKED_VERSION]) + len(head).to_bytes(4, "little") + head + bytes(body)


def unpack_sampled_polygon(data):
    """A packed sampled polygon (version 3, bytes) as the version 2 document it holds
    (version 1 packed comes back as a version 2 document of one polygon, which expands the
    same). Reference implementation of decodeSampledPolygon() in src/lib/sampled_polygon.js."""
    if data[:4] != SAMPLED_POLYGON_MAGIC or data[4] != PACKED_VERSION:
        raise ValueError("Not a version 3 sampled polygon")
    length = int.from_bytes(data[5:9], "little")
    header = json.loads(data[9:9 + length].decode())
    position = 9 + length

    def number():
        nonlocal position
        v, shift = 0, 0
        while True:
            byte = data[position]
            position += 1
            v |= (byte & 0x7F) << shift
            shift += 7
            if byte < 0x80:
                break
        return v // 2 if v % 2 == 0 else -(v + 1) // 2

    polygons = []
    for meta in header["polygons"]:
        n, count = meta["samples"], meta["vertices"]
        polygon = {k: v for k, v in meta.items() if k not in ("samples", "vertices")}
        polygon["times"] = [number() for _ in range(n)]
        times = _undeltas(polygon["times"])
        for key in ("lon", "lat"):
            vertices = []
            for i in range(count):
                vertices.append([])
                for k in range(n):
                    vertices[i].append(_predict(vertices, i, times, k) + number())
            polygon[key] = [_deltas(v) for v in vertices]
        polygons.append(polygon)
    if position != len(data):
        raise ValueError("Packed sampled polygon has %d bytes left over" % (len(data) - position))
    return {**{k: v for k, v in header.items() if k != "polygons"}, "version": 2, "polygons": polygons}


def expand_sampled_polygon(compact):
    """CZML packets (a list of dicts, starting with the document packet, which has no clock)
    for a compact sampled polygon (or a packed one: bytes): for each polygon, its vertices
    and then the polygon. Reference implementation of src/lib/sampled_polygon.js."""
    if isinstance(compact, (bytes, bytearray)):
        compact = unpack_sampled_polygon(compact)
    if compact.get("format") != SAMPLED_POLYGON_FORMAT or compact.get("version") not in SAMPLED_POLYGON_VERSIONS:
        raise ValueError("Not a version %s sampled polygon" % " or ".join(map(str, SAMPLED_POLYGON_VERSIONS)))
    packets = [{"id": "document", "version": CZML_VERSION, "name": compact["name"]}]
    for polygon in (compact["polygons"] if compact["version"] == 2 else [compact]):
        packets += _expand_polygon(polygon, named=compact["version"] == 2)
    return packets


def _expand_polygon(polygon, named):
    times = [t / polygon["time_scale"] for t in _undeltas(polygon["times"])]
    scale = polygon["coord_scale"]
    packets, refs = [], []
    for i, (lon_deltas, lat_deltas) in enumerate(zip(polygon["lon"], polygon["lat"])):
        vertex_id = polygon["vertex_id"].replace("{i}", "%02d" % i)
        samples = []
        for t, lon, lat in zip(times, _undeltas(lon_deltas), _undeltas(lat_deltas)):
            samples += [t, lon / scale, lat / scale, 0]
        packets.append({
            "id": vertex_id,
            "availability": polygon["availability"],
            "position": {"epoch": polygon["epoch"], "cartographicDegrees": samples,
                         "interpolationAlgorithm": "LINEAR"},
        })
        refs.append(vertex_id + "#position")
    packet = {"id": polygon["id"]}
    if named and "name" in polygon:
        packet["name"] = polygon["name"]
    packet["availability"] = polygon["availability"]
    packet["polygon"] = {"show": True, "material": {"solidColor": {"color": {"rgba": polygon["rgba"]}}}}
    if "granularity" in polygon:
        packet["polygon"]["granularity"] = polygon["granularity"]
    packet["polygon"]["positions"] = {"references": refs}
    packets.append(packet)
    return packets
