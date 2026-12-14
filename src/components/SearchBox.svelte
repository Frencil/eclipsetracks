<script>
    // The globe's place search, first in its toolbar's group of buttons (mounted there by
    // lib/toolbar.js), in place of Cesium's Geocoder widget, working as it did: a button
    // that, as a toggle, opens a box to type a place in (unrolling leftward from it) or, open
    // already, closes it (cleared). As the place is typed, suggestions show below it, to
    // pick with the mouse or the arrow keys and Enter (hanging from the box, squared off like
    // the toolbar's other panels); Enter without one picked searches for
    // what's typed. Either way, the camera flies to the place, and the box shows its name.
    // In the vertical layout, the box (and its suggestions) drops below the toolbar instead,
    // flush against the globe's right edge, like the toolbar's other panels (see app.css).
    // Escape closes the box. So does pressing another of the toolbar's buttons (so only one
    // thing the toolbar opens is open at a time), or anything else while it's empty.
    // `search` finds places, and flies to them (see lib/place_search.js).
    import LoaderCircle from '@lucide/svelte/icons/loader-circle';
    import Search from '@lucide/svelte/icons/search';
    import { onMount, tick } from 'svelte';
    import { layout } from '../lib/layout.svelte.js';

    let { search } = $props();

    // How long typing pauses before suggestions are looked up, in milliseconds
    const SUGGEST_DELAY = 300;

    let root;
    let input;
    let open = $state(false);
    let text = $state('');
    let suggestions = $state.raw([]);
    let active = $state(-1); // the suggestion picked with the arrow keys, if any
    let searching = $state(false);
    let suggestTimer = null;

    async function openBox() {
        open = true;
        await tick();
        input?.focus();
    }
    function close() {
        open = false;
        text = '';
        hideSuggestions();
        search.clear();
        searching = false;
        input?.blur();
    }
    function hideSuggestions() {
        clearTimeout(suggestTimer);
        suggestions = [];
        active = -1;
    }

    function onInput(event) {
        hideSuggestions();
        const query = event.currentTarget.value;
        suggestTimer = setTimeout(async () => {
            const found = await search.suggest(query);
            if (open && query === text) { suggestions = found; }
        }, SUGGEST_DELAY);
    }

    async function go(place) {
        hideSuggestions();
        text = place.displayName;
        await search.flyTo(place);
    }
    async function submit() {
        if (active >= 0) { return go(suggestions[active]); }
        const query = text;
        if (!query.trim()) { return; }
        hideSuggestions();
        searching = true;
        const place = await search.search(query);
        if (!searching || query !== text) { return; }
        searching = false;
        if (place) { await go(place); }
    }

    function onKeyDown(event) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!suggestions.length) { return; }
            const step = event.key === 'ArrowDown' ? 1 : -1;
            active = (active + step + suggestions.length + 1) % (suggestions.length + 1);
            if (active === suggestions.length) { active = -1; }
        } else if (event.key === 'Enter') {
            submit();
        } else if (event.key === 'Escape') {
            close();
        } else {
            return;
        }
        event.preventDefault();
    }

    // Pressing anywhere else: closes the box if it's another of the toolbar's buttons, or the
    // box is empty; otherwise just hides the suggestions
    onMount(() => {
        const onPointerDown = event => {
            if (!open || root.contains(event.target)) { return; }
            if (event.target.closest?.('.cesium-viewer-toolbar') || !text.trim()) {
                close();
            } else {
                hideSuggestions();
            }
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        // Collapsing the toolbar's tools group (see lib/toolbar.js), however it's done, closes
        // the box with it
        const onToolsClose = () => { if (open) { close(); } };
        document.addEventListener('et-tools-close', onToolsClose, true);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('et-tools-close', onToolsClose, true);
            clearTimeout(suggestTimer);
            search.clear();
        };
    });
</script>

<!-- 40px square in the group, the box hanging out leftward from under the button (or, in the
     vertical layout, dropping below the group: see above). Its outer (bottom left) corner is
     rounded, as the group's first: the button's, or, open, the box's. -->
{#snippet box(classes, style)}
    <input bind:this={input} bind:value={text} type="text" enterkeyhint="search" placeholder="Enter an address or landmark..."
           aria-label="Search for a place" autocomplete="off" spellcheck="false" tabindex={open ? 0 : -1}
           oninput={onInput} onkeydown={onKeyDown}
           class="h-10 border-surface-800 bg-surface-950 text-sm text-surface-200 outline-none
                  placeholder:text-surface-500 {classes}" {style} />
{/snippet}
{#snippet list(classes, width)}
    {#if open && suggestions.length}
        <ul role="listbox" aria-label="Places"
            class="overflow-hidden rounded-bl-base border-x border-b border-surface-800 bg-surface-950 py-1 text-sm
                   text-surface-200 {classes}" style:width={width}>
            {#each suggestions as place, i (i)}
                <li role="option" aria-selected={i === active}>
                    <button type="button" onclick={() => go(place)} onpointerenter={() => (active = i)}
                            class="w-full px-3 py-1.5 text-left {i === active ? 'bg-surface-800 text-warning-500' : ''}">
                        {place.displayName}
                    </button>
                </li>
            {/each}
        </ul>
    {/if}
{/snippet}

<div bind:this={root} class="et-search size-10 shrink-0 {layout.vertical ? '' : 'relative'}">
    {#if layout.vertical}
        <!-- Below the group (whose bottom border it shares), past the tools button to the
             globe's edge: the group's its containing block -->
        {@const width = 'min(312px, calc(100vw - 64px))'}
        <div class="absolute top-[39px] right-[-40px] flex flex-col items-end {open ? '' : 'invisible'}">
            {@render box(`border pr-3 pl-3 ${suggestions.length ? '' : 'rounded-bl-base'} border-r-0`, `width: ${width}`)}
            {@render list('border-r-0', width)}
        </div>
    {:else}
        {@render box(`absolute top-0 right-0 rounded-bl-base border-b border-l transition-[width,padding] duration-200 ease-out
                      ${open ? 'pr-13 pl-3' : 'pointer-events-none border-transparent p-0'}`,
            `width: ${open ? 'min(260px, calc(100vw - 216px - var(--clock-bar, 0px)))' : '0px'}`)}
    {/if}
    <button type="button" onclick={() => (open ? close() : openBox())}
            aria-label={open ? 'Close search' : 'Search for a place'} title={open ? 'Close search' : 'Search for a place'}
            aria-expanded={open}
            class="hover-accent relative flex size-10 items-center justify-center border-b border-l border-surface-800
                   bg-surface-950 hover:bg-surface-800 {open ? 'text-warning-500' : 'rounded-bl-base text-surface-200'}">
        {#if searching}
            <LoaderCircle size={20} class="animate-spin" aria-hidden="true" />
        {:else}
            <Search size={20} aria-hidden="true" />
        {/if}
    </button>
    {#if !layout.vertical}
        {@render list('absolute top-full right-0', 'min(260px, calc(100vw - 216px - var(--clock-bar, 0px)))')}
    {/if}
</div>
