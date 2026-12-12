// The page's layout, by the screen's width. With room for the side panel beside the globe (at
// least twice the panel's width: 40rem, Tailwind's `sm` breakpoint), the panel is a column at
// the left that slides off to the side. Without it, the layout is vertical: the panel's
// header (title and tabs) spans the top of the screen, above the globe, and the rest of the
// panel unrolls down from under it, over the globe, to fill the screen.

const roomForPanel = window.matchMedia('(min-width: 40rem)');

// `touch`: whether the screen has no hovering (no mouse: a touch screen's). Without it, the
// globe's features are selected by tapping, one at a time, with nothing hovered, and their
// tooltips go in the globe's top left corner instead of by the tap (see GlobeTooltip).
const noHover = window.matchMedia('(hover: none)');

export const layout = $state({ vertical: !roomForPanel.matches, touch: noHover.matches });

roomForPanel.addEventListener('change', event => (layout.vertical = !event.matches));
noHover.addEventListener('change', event => (layout.touch = event.matches));
