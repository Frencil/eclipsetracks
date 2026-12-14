<script>
    // An eclipse symbol at tooltip size (see GlobeTooltip), on a tile like the track maps'
    // badges: an event type's (type: 'total', 'annular' or 'hybrid'), or, given a magnitude
    // (0 to 1: the fraction of the Sun's diameter the Moon covers), a partial eclipse's.
    //
    // Drawn like the maps' symbols (see MapDefs), with the same corona, but with a thinner
    // ring of sunlight (RING_INNER to RING_OUTER, overlapping the rays' bases so it's joined
    // to them), the same in every one, so they read as one sequence from the faintest
    // partial eclipse to the umbra: a partial eclipse is the ring and the Sun's disc within
    // it, with the Moon (the ring's inner size) come that far over it from the right
    // (whichever way the Moon really comes from: this only shows how much of the Sun it
    // covers), the ring showing all round however far; an annular eclipse is the ring alone
    // around the Moon; a total one's rays float, with no ring, and reach further; a hybrid has the ring's left
    // half.
    import { CORONA_INNER, circle, corona, totalCorona } from '../lib/eclipse_symbols.js';

    let { type = null, magnitude = null, size = 64 } = $props();

    const id = $props.id();
    const RING_OUTER = CORONA_INNER + 1;
    const RING_INNER = RING_OUTER - 5;
    const ring = circle(RING_OUTER) + circle(RING_INNER);
    // The Moon's centre: its left edge the magnitude's fraction of the disc's diameter in from
    // the disc's right edge (inside the ring, so any magnitude shows), centred (annular) at 1
    const moonX = $derived(50 + 2 * RING_INNER * (1 - Math.min(Math.max(magnitude ?? 0, 0), 1)));
</script>

<svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true"
     class="shrink-0 rounded-base border border-surface-500 bg-surface-900">
    <g transform="translate(12 12) scale(0.76)" class="fill-warning-500 stroke-warning-500">
        <path d={type === 'total' && magnitude === null ? totalCorona : corona} stroke="none" />
        {#if magnitude !== null}
            <defs>
                <mask id="{id}-sun">
                    <path d={circle(RING_OUTER)} fill="white" stroke="none" />
                    <circle cx={moonX} cy="50" r={RING_INNER} fill="black" stroke="none" />
                </mask>
            </defs>
            <path d={circle(RING_OUTER)} mask="url(#{id}-sun)" stroke="none" />
            <path d={ring} fill-rule="evenodd" stroke="none" />
        {:else if type === 'annular'}
            <path d={ring} fill-rule="evenodd" stroke="none" />
        {:else if type === 'hybrid'}
            <defs>
                <clipPath id="{id}-half"><rect width="50" height="100" /></clipPath>
            </defs>
            <path d={ring} fill-rule="evenodd" stroke="none" clip-path="url(#{id}-half)" />
            <path d="M50 {50 - RING_OUTER}V{50 + RING_OUTER}" fill="none" stroke-width="1"
                  vector-effect="non-scaling-stroke" />
        {/if}
    </g>
</svg>
