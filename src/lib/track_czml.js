// Each event's umbral track CZML (its limits, central line, outline and clock), fetched once,
// for the globe's event view. (Views of many tracks, and track maps, use the low-fidelity
// outlines instead: see outlines.js.) Treat the result as read-only.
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
