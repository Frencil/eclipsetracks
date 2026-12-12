// Which of an event's layers are shown on the globe (named for what they are whatever the
// eclipse: the central shadow is the umbra, the antumbra or, for a hybrid, both; the
// partial shadow is the penumbra) (see setLayerVisible() in globe.js).
// The same for every event: hiding the shadow keeps it hidden on the next event too. Every
// layer starts shown but the penumbral track (excluded by the penumbral shadow).
// `available` says whether an event has a layer; `planned` layers aren't built yet, and are
// listed (disabled) to hold their place. Showing a layer hides those it `excludes` (the
// penumbral track and shadow show the same thing two ways: one at a time is enough). `layerLoading` says which are still being
// downloaded or built for the event shown (set by globe.js).

export const LAYERS = [
    { name: 'umbralShadow', label: 'Central Shadow', available: event => event.has_umbral_shadow },
    { name: 'umbralTrack', label: 'Central Track' },
    { name: 'penumbralShadow', label: 'Partial Shadow', available: event => event.has_penumbral_shadow,
      excludes: ['penumbralTrack'] },
    { name: 'penumbralTrack', label: 'Partial Track', available: event => event.has_penumbral_track,
      excludes: ['penumbralShadow'] },
];

export const layerVisibility = $state(Object.fromEntries(LAYERS.filter(l => !l.planned).map(({ name }) => [name, name !== 'penumbralTrack'])));

export const layerLoading = $state(Object.fromEntries(LAYERS.map(({ name }) => [name, false])));

// Show or hide a layer, hiding the layers it excludes when it's shown
export function toggleLayer(name) {
    const show = !layerVisibility[name];
    if (show) {
        for (const other of LAYERS.find(layer => layer.name === name)?.excludes ?? []) { layerVisibility[other] = false; }
    }
    layerVisibility[name] = show;
}
