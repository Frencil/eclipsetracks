<script>
    // A list of checkboxes choosing values into a set (a SvelteSet). None checked means no
    // filtering, the same as all checked. "Clear All" (top right, while any are checked)
    // unchecks them all. The labels' text is shadowed in the panel's colour, to stand out
    // over the globe where the panel lets it show through (see SidePanel).
    let { options, chosen } = $props(); // options: [{ value, label }]
</script>

<div class="relative">
    {#if chosen.size}
        <button type="button" onclick={() => chosen.clear()}
                class="hover-accent absolute top-0 right-0 border border-surface-800 px-2 py-1 text-sm text-surface-200
                       hover:bg-surface-900">Clear All</button>
    {/if}
    <ul class="space-y-1">
        {#each options as { value, label } (value)}
            <li>
                <label class="inline-flex cursor-pointer items-center gap-3 py-1 text-sm text-surface-200 text-shadow-md text-shadow-surface-950">
                    <input type="checkbox" class="checkbox cursor-pointer" checked={chosen.has(value)}
                           onchange={e => (e.currentTarget.checked ? chosen.add(value) : chosen.delete(value))} />
                    {label}
                </label>
            </li>
        {/each}
    </ul>
</div>
