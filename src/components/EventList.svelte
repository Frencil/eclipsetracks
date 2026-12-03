<script>
    import { onMount } from 'svelte';
    import { SvelteSet } from 'svelte/reactivity';
    import { eclipses, decadeOf, formatDate, ucwords } from '../lib/eclipses.svelte.js';

    // Events grouped by decade, in index order
    const decades = $derived.by(() => {
        const groups = [];
        for (const iso of eclipses.isos) {
            const decade = decadeOf(iso);
            if (groups.at(-1)?.decade !== decade) {
                groups.push({ decade, events: [] });
            }
            groups.at(-1).events.push(eclipses.events[iso]);
        }
        return groups;
    });

    // Only the decade of the event the page opened on starts expanded
    const expanded = new SvelteSet([decadeOf(eclipses.initialIso)]);

    function toggle(decade) {
        if (expanded.has(decade)) { expanded.delete(decade); } else { expanded.add(decade); }
    }

    // Scroll the list so the event the page opened on is centered
    let container;
    onMount(() => {
        const row = document.getElementById('tr-' + eclipses.initialIso);
        if (row) {
            container.scrollTop = (row.offsetTop + row.offsetHeight) - Math.round(container.clientHeight / 2);
        }
    });
</script>

<div id="other_eclipses" bind:this={container}>
    <table class="table table-striped table-hover">
        <tbody>
            {#each decades as { decade, events } (decade)}
                {@const isExpanded = expanded.has(decade)}
                <tr id="tr-decade-{decade}" class="active decade" class:expanded={isExpanded}
                    class:collapsed={!isExpanded} onclick={() => toggle(decade)}>
                    <td colspan="2"><span>{decade} - {decade + 9}</span></td>
                </tr>
                {#each events as event (event.iso)}
                    <!-- Collapsed rows are hidden rather than removed so table striping is unchanged -->
                    <tr id="tr-{event.iso}" class={event.iso == eclipses.selectedIso ? 'warning' : 'eclipse'}
                        style:display={isExpanded ? null : 'none'} onclick={() => eclipses.select(event.iso)}>
                        <td><b>{formatDate(event.date)}</b><br><div class="label label-primary"><span class="icon-type"></span> {ucwords(event.type)}</div></td>
                        <td><small>{event.region_string}</small></td>
                    </tr>
                {/each}
            {/each}
        </tbody>
    </table>
</div>
