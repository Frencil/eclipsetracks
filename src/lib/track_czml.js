// Each event's umbral track CZML (its limits, central line, outline and clock), fetched once
// and shared: the globe draws it and track maps take their outlines from it. Treat the
// result as read-only.
const tracks = new Map();

export function loadTrackCzml(event) {
    if (!tracks.has(event.iso)) {
        const czml = fetch(event.umbral_track_path).then(response => {
            if (!response.ok) { throw new Error(response.url + ': ' + response.status); }
            return response.json();
        });
        czml.catch(() => tracks.delete(event.iso)); // let a failed load be retried
        tracks.set(event.iso, czml);
    }
    return tracks.get(event.iso);
}
