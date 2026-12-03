<script>
    import { formatDate, ucwords } from '../lib/eclipses.svelte.js';

    let { event } = $props();
</script>

{#if event}
    <div class="row">
        <div class="col-xs-4"><h4><div class="label label-danger"><span class="icon-date"></span> Date</div></h4></div>
        <div class="col-xs-8"><h4><b>{formatDate(event.date)}</b></h4></div>
    </div>
    <div class="row">
        <div class="col-xs-4"><h4><div class="label label-success"><span class="icon-type"></span> Type</div></h4></div>
        <div class="col-xs-8"><h4>{ucwords(event.type)}</h4></div>
    </div>
    <div class="row">
        <div class="col-xs-4"><h4><div class="label label-info"><span class="icon-regions"></span> Regions</div></h4></div>
        <div class="col-xs-8" style="font-size: 13px;">{event.region_string}</div>
    </div>
{:else}
    <h4>...</h4>
{/if}
