// Which page the side panel shows: its tabs, in order by depth (Find Eclipse Tracks, then
// the most recently viewed event). `direction` says which way the last move went (1 to a
// tab further right, -1 back left), for the page transition.

export const PAGES = {
    find: { depth: 0 },
    event: { depth: 1 },
};

class Navigation {
    page = $state('event');
    direction = $state(1);

    go(page) {
        if (page === this.page) { return; }
        this.direction = PAGES[page].depth > PAGES[this.page].depth ? 1 : -1;
        this.page = page;
    }
}

export const navigation = new Navigation();
