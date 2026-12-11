// The shapes of the eclipse symbols, in a 100 x 100 box centred on the Sun: the map badges'
// (MapDefs) and the tooltips' (EclipseGlyph)

// The corona: separate triangular rays around where the Moon's disc is (no ring joining
// them: a ring of sunlight is what an annular eclipse has and a total one doesn't), from
// CORONA_INNER out
const RAYS = 12;
export const CORONA_INNER = 30;
export const corona = Array.from({ length: RAYS }, (_, i) => {
    const a = (i * 2 * Math.PI) / RAYS;
    const spread = Math.PI / RAYS / 1.7;
    return 'M' + point(CORONA_INNER, a - spread) + 'L' + point(47, a) + 'L' + point(CORONA_INNER, a + spread) + 'Z';
}).join('');

function point(r, a) {
    return (50 + r * Math.sin(a)).toFixed(1) + ' ' + (50 - r * Math.cos(a)).toFixed(1);
}

// A circle's path, radius r, centred on the Sun
export function circle(r) {
    return `M${50 - r} 50a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
}
