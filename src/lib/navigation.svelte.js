// Which page the side panel shows: its tabs, in order by depth (Find Eclipse Tracks, then
// the most recently viewed event). `direction` says which way the last move went (1 to a
// tab further right, -1 back left), for the page transition, and `swipe` whether it's
// shown at all (not when the page was or will be out of sight: see go()).

export const PAGES = {
    find: { depth: 0 },
    event: { depth: 1 },
};

class Navigation {
    page = $state('event');
    direction = $state(1);
    swipe = $state(true);

    // Open a page; with swipe false, it replaces the last without the transition (e.g. in the
    // vertical layout, while the panel's collapsed before or after, so the pages aren't seen
    // side by side: the panel's own unrolling is all there is to see)
    go(page, { swipe = true } = {}) {
        if (page === this.page) { return; }
        this.swipe = swipe;
        this.direction = PAGES[page].depth > PAGES[this.page].depth ? 1 : -1;
        this.page = page;
    }
}

export const navigation = new Navigation();
