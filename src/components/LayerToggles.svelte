<script>
    // A column of pill toggles, one per layer of the selected event on the globe (see
    // lib/layers.svelte.js). A layer the event doesn't have, or that's only planned, is shown
    // disabled.
    import Eye from '@lucide/svelte/icons/eye';
    import EyeOff from '@lucide/svelte/icons/eye-off';
    import { LAYERS, layerVisibility } from '../lib/layers.svelte.js';

    let { event } = $props();
</script>

<div class="flex flex-col gap-2">
    {#each LAYERS as { name, label, available, planned } (name)}
        {@const missing = planned || (available && !available(event))}
        {@const on = !missing && layerVisibility[name]}
        <button type="button" disabled={missing} aria-pressed={on}
                title={planned ? label + ': coming soon' : missing ? 'No ' + label.toLowerCase() + ' for this event' : (on ? 'Hide ' : 'Show ') + label.toLowerCase()}
                onclick={() => (layerVisibility[name] = !layerVisibility[name])}
                class="flex w-full items-center justify-between rounded-full border border-surface-800 py-1.5 pr-3 pl-4
                       text-sm disabled:opacity-40
                       {on ? 'bg-surface-900 text-surface-100 hover:bg-surface-800'
                           : 'text-surface-400 enabled:hover:bg-surface-900'}">
            {label}
            {#if on}
                <Eye size={18} aria-hidden="true" />
            {:else}
                <EyeOff size={18} aria-hidden="true" />
            {/if}
        </button>
    {/each}
</div>
