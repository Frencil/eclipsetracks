// The page's layout, by the screen's width. With room for the side panel beside the globe (at
// least twice the panel's width: 40rem, Tailwind's `sm` breakpoint), the panel is a column at
// the left that slides off to the side. Without it, the layout is vertical: the panel's
// header (title and tabs) spans the top of the screen, above the globe, and the rest of the
// panel unrolls down from under it, over the globe, to fill the screen.

const roomForPanel = window.matchMedia('(min-width: 40rem)');

export const layout = $state({ vertical: !roomForPanel.matches });

roomForPanel.addEventListener('change', event => (layout.vertical = !event.matches));
