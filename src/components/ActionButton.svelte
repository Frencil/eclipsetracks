<script>
    // A prominent button leading somewhere (`onclick`): a pill, a step lighter than the panel,
    // its label (`children`) and chevron in the success colour, turning a dark success colour
    // on hover. `small` for one in a tight space (e.g. a tooltip).
    import ChevronRight from '@lucide/svelte/icons/chevron-right';

    let { onclick, small = false, children } = $props();
</script>

<button type="button" {onclick}
        class="flex items-center gap-1 rounded-full border border-success-700 bg-surface-900 font-semibold whitespace-nowrap
               text-success-500 hover:bg-success-950 {small ? 'py-1 pr-2.5 pl-3.5 text-sm' : 'py-2 pr-4 pl-5'}">
    {@render children()}
    <ChevronRight size={small ? 16 : 18} aria-hidden="true" />
</button>
