// Cesium's toolbar (home, scene mode, base layer and navigation help, at the globe's top
// right), led by our own place search (see SearchBox: Cesium's is left out, see
// createGlobe()), keeps its buttons and what they do, but with our icons (Lucide's, like the
// rest of the site's, and, for the scene modes, our own in their style: see SceneModeIcon)
// in place of Cesium's. app.css hides Cesium's own, and styles the buttons like ours, as
// one group.
//
// The group is collapsed behind a button of our own (wrench: "tools"), at its right end, to
// start with, whatever the screen: pressed, the group swipes out leftward from under it,
// and the button stays lit, its icon a chevron pointing right to collapse it again (which
// also closes whatever the group had open). Its panels hang flush against the globe's right
// edge, past the button (see app.css).
//
// The scene mode picker's button shows the mode the globe's in: it gets every mode's icon,
// and app.css shows the one for its mode (Cesium marks the button with it). Its drop down's
// buttons each get their mode's.
import { mount, unmount } from 'svelte';
// Per-icon imports: the package's index would compile all ~1,700 icons into every build
import ChevronRight from '@lucide/svelte/icons/chevron-right';
import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
import House from '@lucide/svelte/icons/house';
import Layers from '@lucide/svelte/icons/layers';
import Wrench from '@lucide/svelte/icons/wrench';
import SceneModeIcon from '../components/SceneModeIcon.svelte';
import SearchBox from '../components/SearchBox.svelte';
import { createPlaceSearch } from './place_search.js';

const SIZE = 20;

// The scene modes (as Cesium names them in its classes: see SceneModeIcon for their icons),
// and the click each of the drop down's buttons is bound to
const MODES = [
    { name: '3D', morph: 'morphTo3D' },
    { name: '2D', morph: 'morphTo2D' },
    { name: 'ColumbusView', morph: 'morphToColumbusView' },
];

// Put the search and the icons in the viewer's toolbar. Returns a function that takes them
// out again.
export function decorateToolbar(viewer) {
    const toolbar = viewer.container.querySelector('.cesium-viewer-toolbar');
    if (!toolbar) { return () => {}; }
    const mounted = [];
    const add = (target, icon, modifier = '', props = {}) => {
        if (!target) { return; }
        mounted.push(mount(icon, {
            target,
            props: { size: SIZE, 'aria-hidden': 'true', class: `et-toolbar-icon ${modifier}`.trim(), ...props },
        }));
    };

    // Our place search, in place of Cesium's (see SearchBox), first in the group
    mounted.push(mount(SearchBox, { target: toolbar, anchor: toolbar.firstChild, props: { search: createPlaceSearch(viewer) } }));
    add(toolbar.querySelector('.cesium-home-button'), House);
    const picker = toolbar.querySelector('.cesium-sceneModePicker-wrapper');
    if (picker) {
        const current = picker.querySelector(':scope > button:first-child');
        for (const { name, morph } of MODES) {
            add(current, SceneModeIcon, `et-toolbar-mode-${name}`, { mode: name });
            add(picker.querySelector(`[data-bind*="click: ${morph}"]`), SceneModeIcon, '', { mode: name });
        }
    }
    add(toolbar.querySelector(':scope > button:has(> .cesium-baseLayerPicker-selected)'), Layers);
    add(toolbar.querySelector('.cesium-navigation-help-button'), CircleQuestionMark);

    // The group, collapsed behind its button
    const group = document.createElement('div');
    group.className = 'et-tools-group';
    while (toolbar.firstChild) { group.appendChild(toolbar.firstChild); }
    toolbar.appendChild(group);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'cesium-button cesium-toolbar-button et-tools-toggle';
    toolbar.appendChild(toggle);
    add(toggle, Wrench, 'et-tools-closed-icon');
    add(toggle, ChevronRight, 'et-tools-open-icon');
    const setOpen = open => {
        toolbar.classList.toggle('et-tools-open', open);
        toggle.title = open ? 'Hide tools' : 'Show tools';
        toggle.setAttribute('aria-label', toggle.title);
        toggle.setAttribute('aria-expanded', String(open));
        group.inert = !open;
        if (!open) {
            // Whatever the group had open closes with it: the search hears it (see SearchBox),
            // however the button was pressed (by keyboard too: no pointer down)
            if (viewer.baseLayerPicker) { viewer.baseLayerPicker.viewModel.dropDownVisible = false; }
            if (viewer.sceneModePicker) { viewer.sceneModePicker.viewModel.dropDownVisible = false; }
            if (viewer.navigationHelpButton) { viewer.navigationHelpButton.viewModel.showInstructions = false; }
            toolbar.dispatchEvent(new Event('et-tools-close'));
        }
    };
    toggle.addEventListener('click', () => setOpen(!toolbar.classList.contains('et-tools-open')));
    setOpen(false);

    return () => {
        for (const component of mounted) { unmount(component); }
    };
}
