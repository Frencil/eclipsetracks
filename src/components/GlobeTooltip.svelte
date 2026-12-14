<script>
    // A tooltip for what's on the globe: a track (by iso), with its map and title, or any
    // other feature (an event's: { text, glyph, grab }, glyph being EclipseGlyph's props, or
    // null, and grab whether it can be dragged, said in a last, dimmer line), by its text
    // (lines broken at newlines), beside its eclipse symbol. Its lines never wrap. It
    // follows the mouse (the globe only says what's
    // under it, when that changes; the position comes from the page's own pointer events),
    // or, given an anchor (client pixels, e.g. where a selected feature was clicked), stays
    // there; with an anchor of null, it's hidden. An anchored track's tooltip, given
    // `onExplore`, also has a button opening its event (onExplore hears its iso): it takes
    // the pointer, where other tooltips let it through to the globe.
    //
    // Without a mouse (see lib/layout.svelte.js), an anchored tooltip hangs from the globe's
    // top edge instead, whatever the anchor does (even out of sight): as wide as it needs to
    // be, centred between what's in the globe's top left corner (`cornerLeft` pixels from its
    // left edge, the range column's collapse button's right edge, in the vertical layout:
    // see App; otherwise the range column's right edge) and the toolbar's tools button (its
    // group, expanded, goes over it: see app.css), and at most as wide as that. Its
    // graphic (the track's map, or the symbol) and text side by side: where they don't fit,
    // the graphic shrinks, down to as tall as the text, and then the text's cut short (with
    // an ellipsis).
    import Grab from '@lucide/svelte/icons/grab';
    import { eclipses, eventTitle } from '../lib/eclipses.svelte.js';
    import { layout } from '../lib/layout.svelte.js';
    import ActionButton from './ActionButton.svelte';
    import EclipseGlyph from './EclipseGlyph.svelte';
    import TrackMap from './track_map/TrackMap.svelte';

    let { iso = null, feature = null, anchor = undefined, onExplore = null, cornerLeft = null } = $props();

    const event = $derived(iso ? eclipses.events[iso] : null);
    const cornered = $derived(layout.touch && anchor !== undefined);
    // In the vertical layout (narrow screens), smaller type, and a feature's symbol always the
    // same size: as tall as two lines of text, with a little room
    const narrow = $derived(layout.vertical);
    const textSize = $derived(narrow ? 'text-xs' : 'text-sm');
    const NARROW_GLYPH = 2 * 16 + 8;
    const shown = $derived((event || feature) && (cornered || anchor !== null));
    const explore = $derived(event && (cornered || anchor) && onExplore);

    // Offset from the pointer, below and right of it, flipped to its other side where it
    // would run past the screen's right edge, or the globe's bottom: the top of Cesium's
    // credits, or of the clock's controls (marked data-globe-bottom: see ClockControls), with
    // a margin, so it never covers them, or anything below the globe (the side panel's
    // footer, in the vertical layout). Never past the globe's top, or over the range
    // column, either.
    const OFFSET = 16;
    const MARGIN = 8;
    let mouse = $state({ x: 0, y: 0 });
    // Its size, measured once it's shown, and again whenever its content changes it
    let width = $state(0);
    let height = $state(0);
    let textHeight = $state(0); // the corner's text's (see below)
    let exploreWidth = $state(0); // the corner's Explore Track button's, in full (see below)
    // The corner's tooltip's padding and borders, across
    const TOOLTIP_FRAME = 8 + 6 + 2;
    // The window's width, for the corner's (read again as it changes)
    let windowWidth = $state(0);
    const position = $derived.by(() => {
        void windowWidth;
        const globe = document.querySelector('.cesium-viewer')?.getBoundingClientRect();
        const left = document.querySelector('[data-range-column]')?.getBoundingClientRect().right ?? globe?.left ?? 0;
        if (cornered) {
            const from = cornerLeft === null ? left : (globe?.left ?? 0) + cornerLeft;
            const toolbar = document.querySelector('.cesium-viewer-toolbar .et-tools-toggle')?.getBoundingClientRect();
            const to = toolbar?.left ?? globe?.right ?? window.innerWidth;
            const span = Math.max(0, to - from);
            return { x: from, y: globe?.top ?? 0, width: span };
        }
        const pointer = anchor ?? mouse;
        const below = [...document.querySelectorAll('.cesium-viewer-bottom, [data-globe-bottom]')]
            .map(element => element.getBoundingClientRect().top);
        const top = (globe?.top ?? 0) + MARGIN;
        const bottom = Math.min(globe?.bottom ?? window.innerHeight, ...below) - MARGIN;
        const x = pointer.x + OFFSET + width > window.innerWidth ? pointer.x - OFFSET - width : pointer.x + OFFSET;
        const y = pointer.y + OFFSET + height > bottom ? pointer.y - OFFSET - height : pointer.y + OFFSET;
        return { x: Math.max(left, x), y: Math.max(top, Math.min(y, bottom - height)) };
    });
</script>

<!-- Tracked all the time, so a tooltip appears in the right place -->
<svelte:window onpointermove={e => (mouse = { x: e.clientX, y: e.clientY })} bind:innerWidth={windowWidth} />

<!-- A feature's lines, each cut short rather than wrapped, and, if it can be dragged, a
     dimmer, smaller line saying so -->
{#snippet featureText()}
    {#each feature.text.split('\n') as line, i (i)}
        <p class="truncate {textSize} text-surface-200">{line}</p>
    {/each}
    {#if feature.grab}
        <p class="mt-0.5 flex items-center gap-1 text-surface-400 {narrow ? 'text-[10px]' : 'text-xs'}">
            <Grab size={narrow ? 10 : 12} aria-hidden="true" class="shrink-0" />
            <span class="truncate">Grab to drag</span>
        </p>
    {/if}
{/snippet}

{#if shown && cornered}
    <!-- In the corner: the graphic (aspect: its width over its height) shrinks to no less than
         the text's height; the text keeps its width, up to what that leaves -->
    {@const aspect = event ? 2 : 1}
    {@const fixed = !event && narrow}
    {@const gap = 12}
    {@const textRoom = position.width - TOOLTIP_FRAME - textHeight * aspect - gap}
    <!-- Centred in the span between the corner's buttons by the span itself (it slides as
         the column collapses or expands), whatever its width, never measured: so it never
         starts off centre -->
    <div class="pointer-events-none fixed top-0 left-0 z-[5] flex justify-center transition-transform duration-200 ease-out"
         style:transform="translate({position.x}px, {position.y}px)" style:width="{position.width}px">
    <div bind:offsetHeight={height} role="tooltip"
         class="{explore ? 'pointer-events-auto' : ''} flex max-w-full items-center rounded-b-base border-x border-b
                border-surface-800 bg-surface-950 py-2 pr-1.5 pl-2" style:gap="{gap}px">
        <!-- (A feature's symbol, on a narrow screen, is its fixed size: see NARROW_GLYPH) -->
        <div class="[&_svg]:size-full [&>div]:size-full! {fixed ? 'shrink-0' : 'shrink'}"
             style:flex-basis="{event ? 160 : fixed ? NARROW_GLYPH : 64}px"
             style:min-width="{fixed ? NARROW_GLYPH : textHeight * aspect}px" style:aspect-ratio={aspect}>
            {#if event}
                <TrackMap id={event.iso} width={160} height={80} label="" />
            {:else if feature.glyph}
                <EclipseGlyph {...feature.glyph} size={fixed ? NARROW_GLYPH : 64} />
            {/if}
        </div>
        <div bind:offsetHeight={textHeight} class="flex min-w-0 shrink-0 flex-col items-start"
             style:max-width="calc(100% - {(fixed ? NARROW_GLYPH : textHeight * aspect) + gap}px)">
            {#if event}
                <p class="max-w-full truncate {textSize} text-surface-200">{eventTitle(event)}</p>
                {#if explore}
                    <!-- Small, and where "Explore Track" doesn't fit (as wide as the
                         button would be, measured out of sight, against the most the text
                         can have), just "Explore", cut short (with an ellipsis) where that
                         doesn't either: never the chevron -->
                    <div class="relative mt-1.5 flex max-w-full min-w-0">
                        <div class="invisible absolute top-0 left-0" aria-hidden="true" inert bind:offsetWidth={exploreWidth}>
                            <ActionButton tiny onclick={() => {}}>Explore Track</ActionButton>
                        </div>
                        <ActionButton tiny title="Explore Track" onclick={() => onExplore(event.iso)}>
                            <span class="min-w-0 truncate">{exploreWidth <= textRoom ? 'Explore Track' : 'Explore'}</span>
                        </ActionButton>
                    </div>
                {/if}
            {:else}
                <div class="max-w-full">{@render featureText()}</div>
            {/if}
        </div>
    </div>
    </div>
{:else if shown}
    <div bind:offsetWidth={width} bind:offsetHeight={height} role="tooltip"
         style:transform="translate({position.x}px, {position.y}px)"
         class="{explore ? '' : 'pointer-events-none'} fixed top-0 left-0 z-[5] rounded-base border border-surface-800
                bg-surface-950 p-2 shadow-lg">
        {#if event}
            <div class="flex flex-col items-center gap-2 text-center">
                <TrackMap id={event.iso} width={160} height={80} label="" />
                <p class="{textSize} whitespace-nowrap text-surface-200">{eventTitle(event)}</p>
                {#if explore}
                    <ActionButton small onclick={() => onExplore(event.iso)}>Explore Track</ActionButton>
                {/if}
            </div>
        {:else}
            <div class="flex items-center gap-3">
                {#if feature.glyph}
                    <EclipseGlyph {...feature.glyph} size={narrow ? NARROW_GLYPH : 64} />
                {/if}
                <div class="whitespace-nowrap">{@render featureText()}</div>
            </div>
        {/if}
    </div>
{/if}
