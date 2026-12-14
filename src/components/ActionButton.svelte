<script>
    // A prominent button leading somewhere (`onclick`): a pill, a step lighter than the panel,
    // its label (`children`) and chevron in the success colour, turning a dark success colour
    // on hover. `small` for one in a tight space (e.g. a tooltip), `tiny` for a tighter one.
    // It's never wider than its container: the label gives way (see children), never the
    // chevron.
    import ChevronRight from '@lucide/svelte/icons/chevron-right';

    let { onclick, small = false, tiny = false, title = undefined, children } = $props();
    const padding = $derived(tiny ? 'py-0.5 pr-1.5 pl-2.5 text-xs' : small ? 'py-1 pr-2.5 pl-3.5 text-sm' : 'py-2 pr-4 pl-5');
</script>

<button type="button" {onclick} {title}
        class="flex max-w-full min-w-0 items-center gap-1 rounded-full border border-success-700 bg-surface-900 font-semibold
               whitespace-nowrap text-success-500 hover:bg-success-950 {padding}">
    {@render children()}
    <ChevronRight class="shrink-0" size={tiny ? 14 : small ? 16 : 18} aria-hidden="true" />
</button>
