// Which of an event's layers are shown on the globe (see setLayerVisible() in globe.js).
// The same for every event: hiding the shadow keeps it hidden on the next event too.
// `available` says whether an event has a layer; `planned` layers aren't built yet, and are
// listed (disabled) to hold their place.

export const LAYERS = [
    { name: 'umbralTrack', label: 'Umbral Track' },
    { name: 'umbralShadow', label: 'Umbral Shadow', available: event => event.has_umbral_shadow },
    // Not shown until the penumbral layers are built
    // { name: 'penumbralTrack', label: 'Penumbral Track', planned: true },
    // { name: 'penumbralShadow', label: 'Penumbral Shadow', planned: true },
];

export const layerVisibility = $state(Object.fromEntries(LAYERS.filter(l => !l.planned).map(({ name }) => [name, true])));
