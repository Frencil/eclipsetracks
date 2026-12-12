<script>
    // A column of pill toggles, one per layer of the selected event on the globe (see
    // lib/layers.svelte.js). A layer the event doesn't have, or that's only planned, is shown
    // disabled. A layer shown but still loading (see layerLoading) can't be toggled until it's
    // loaded, and says so: in the tertiary colour, at 75% opacity (a loaded one that's on is in the success
    // colour), with a spinner for its eye. One that's off is a step lighter than the panel.
    import Eye from '@lucide/svelte/icons/eye';
    import EyeOff from '@lucide/svelte/icons/eye-off';
    import LoaderCircle from '@lucide/svelte/icons/loader-circle';
    import { LAYERS, layerLoading, layerVisibility, toggleLayer } from '../lib/layers.svelte.js';

    let { event } = $props();
</script>

<div class="flex flex-col gap-2">
    {#each LAYERS as { name, label, available, planned } (name)}
        {@const missing = planned || (available && !available(event))}
        {@const on = !missing && layerVisibility[name]}
        {@const loading = on && layerLoading[name]}
        <button type="button" disabled={missing} aria-pressed={on} aria-busy={loading}
                title={planned ? label + ': coming soon' : missing ? 'No ' + label.toLowerCase() + ' for this event'
                    : loading ? 'Loading ' + label.toLowerCase() : (on ? 'Hide ' : 'Show ') + label.toLowerCase()}
                onclick={() => { if (!loading) { toggleLayer(name); } }}
                class="flex w-full items-center justify-between rounded-full border border-surface-800 py-1.5 pr-3 pl-4
                       text-sm disabled:opacity-40
                       {loading ? 'cursor-wait bg-tertiary-800 text-surface-100 opacity-75'
                           : on ? 'bg-success-800 text-surface-100 hover:bg-success-700'
                           : 'bg-surface-900 text-surface-400 enabled:hover:bg-surface-800'}">
            {loading ? `Loading ${label}…` : label}
            {#if loading}
                <LoaderCircle size={18} aria-hidden="true" class="animate-spin" />
            {:else if on}
                <Eye size={18} aria-hidden="true" />
            {:else}
                <EyeOff size={18} aria-hidden="true" />
            {/if}
        </button>
    {/each}
</div>
