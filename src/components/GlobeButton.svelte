<script>
    // In the vertical layout (see lib/layout.svelte.js), where the expanded panel covers the
    // globe: a button, centered, that collapses the panel to show the globe (`onclick`), its
    // label (`children`) saying what's there. Not shown beside the globe.
    import { layout } from '../lib/layout.svelte.js';
    import ActionButton from './ActionButton.svelte';

    let { onclick, children } = $props();
</script>

{#if layout.vertical}
    <div class="flex justify-center px-4 py-6">
        <ActionButton {onclick}>{@render children()}</ActionButton>
    </div>
{/if}
