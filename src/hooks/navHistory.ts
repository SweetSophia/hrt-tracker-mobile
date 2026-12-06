import type { ViewKey } from './useAppNavigation';

/**
 * The app's own entries in the browser's session history, so the system Back
 * (Android's back gesture, an edge swipe in iOS Safari, a browser's Back
 * button) walks up through the pages instead of closing the app or leaving
 * the site, which is what it did while every view change only set state.
 *
 * One rule keeps the stack honest: at most one entry per open level. A tab's
 * own page is the base entry, replaced as tabs change. Opening a page from it
 * pushes one entry, moving to a sibling page replaces that entry, and leaving
 * by the in-app back arrow or by a tab goes back through history rather than
 * forward, so no entry is left behind for the next Back to replay. Those
 * above it do stay as the browser's Forward, and when a tab has taken the
 * base's place they belong to another stack; the navigation hook steps back
 * over one rather than show it.
 *
 * Settings on a phone has a level of its own between the list and a page:
 * the category drilled into, recorded in `cat` on its own entry.
 */
export interface NavEntry {
    hrtNav: 1;
    view: ViewKey;
    /** How many entries above the base this one is: 0 for a tab's own page. */
    depth: number;
    cat?: string;
    /** The page this one was opened from, when that isn't its own tab (see ALSO_UNDER). */
    under?: ViewKey;
    /** Modal overlay stacked above `view` without replacing the underlying page. */
    overlay?: 'quick-log';
}

/** The current entry, or null when it isn't one the app wrote. */
export const readNavEntry = (): NavEntry | null => {
    const state = window.history.state;
    return state && state.hrtNav === 1 ? (state as NavEntry) : null;
};

export const navDepth = (): number => readNavEntry()?.depth ?? 0;

// The depth of the entry on screen, and of the one the latest popstate left.
// popstate says only where it landed; comparing the two tells a Forward from
// a Back. Every entry is written here, so this stays in step with history.
let shownDepth = navDepth();
let leftDepth = shownDepth;
let shownOverlay: NavEntry['overlay'] = readNavEntry()?.overlay;
let leftOverlay: NavEntry['overlay'];
let overlayPopBlocked = false;

let activeOverlayHandler: (() => boolean) | null = null;
let pendingOverlayStepBack = false;
let overlayStepTimer = 0;
let queuedStepBack = 0;

export const pushNavEntry = (
    view: ViewKey,
    depth: number,
    cat?: string,
    under?: ViewKey,
    overlay?: NavEntry['overlay'],
) => {
    window.history.pushState({ hrtNav: 1, view, depth, cat, under, overlay } satisfies NavEntry, '');
    shownDepth = depth;
    shownOverlay = overlay;
};

export const replaceNavEntry = (view: ViewKey, depth: number, cat?: string) => {
    window.history.replaceState({ hrtNav: 1, view, depth, cat } satisfies NavEntry, '');
    shownDepth = depth;
    shownOverlay = undefined;
};

const pushQuickLogOverlay = () => {
    const base = readNavEntry();
    const view = base?.view ?? 'home';
    const depth = (base?.depth ?? 0) + 1;
    pushNavEntry(view, depth, base?.cat, base?.under, 'quick-log');
};

/** The depth of the entry the latest popstate moved away from. */
export const depthLeft = () => leftDepth;

/** Whether the latest popstate left a modal overlay entry rather than changing page. */
export const wasOverlayPop = () => leftOverlay === 'quick-log';

/** Whether the latest popstate was refused by an active modal overlay (e.g. pending save). */
export const wasOverlayPopBlocked = () => overlayPopBlocked;

export const isOverlaySteppingBack = () => pendingOverlayStepBack;

// A step back lands a moment later, on popstate, and until it does the
// current entry still reads as the page being left. A second tap on a back
// arrow in that moment would step back again, and from one level down that
// leaves the app, so only one step is ever in flight. Registered here, before
// any component's listener, so it is cleared (and the depths above moved on)
// before they run. The timer only covers a step that never lands.
let traversing = false;
let traverseTimer = 0;
window.addEventListener('popstate', () => {
    const prevOverlay = shownOverlay;
    const current = readNavEntry();
    traversing = false;
    window.clearTimeout(traverseTimer);
    leftDepth = shownDepth;
    leftOverlay = prevOverlay;
    shownDepth = navDepth();
    shownOverlay = current?.overlay;
    overlayPopBlocked = false;

    if (pendingOverlayStepBack) {
        pendingOverlayStepBack = false;
        window.clearTimeout(overlayStepTimer);
        if (activeOverlayHandler) {
            // Reopened (or remounted) while the previous overlay pop was in flight.
            pushQuickLogOverlay();
            queuedStepBack = 0;
            return;
        }
        if (queuedStepBack > 0) {
            const steps = queuedStepBack;
            queuedStepBack = 0;
            stepBack(steps);
        }
        return;
    }

    if (prevOverlay === 'quick-log' && current?.overlay !== 'quick-log' && activeOverlayHandler) {
        const dismissed = activeOverlayHandler();
        if (!dismissed) {
            overlayPopBlocked = true;
            pushQuickLogOverlay();
        }
        return;
    }

    // Browser Forward landed on a closed Quick Log overlay entry; step back off it.
    if (current?.overlay === 'quick-log' && !activeOverlayHandler) {
        pendingOverlayStepBack = true;
        overlayStepTimer = window.setTimeout(() => {
            pendingOverlayStepBack = false;
        }, 1000);
        window.history.go(-1);
    }
});

/**
 * Gives a modal overlay its own history entry so browser Back dismisses the
 * overlay without navigating the underlying page or discarding its draft.
 * `onBackPop` returns true when dismissal was accepted, or false to keep the
 * overlay open (e.g. while a save is pending).
 */
export const acquireOverlayHistory = (onBackPop: () => boolean): (() => void) => {
    activeOverlayHandler = onBackPop;
    if (!pendingOverlayStepBack && readNavEntry()?.overlay !== 'quick-log') {
        pushQuickLogOverlay();
    }
    return () => {
        if (activeOverlayHandler === onBackPop) activeOverlayHandler = null;
        if (!pendingOverlayStepBack && readNavEntry()?.overlay === 'quick-log') {
            pendingOverlayStepBack = true;
            overlayStepTimer = window.setTimeout(() => {
                pendingOverlayStepBack = false;
                queuedStepBack = 0;
            }, 1000);
            window.history.go(-1);
        }
    };
};

/** Go back `steps` entries, unless a step back is already on its way. Returns whether it went. */
export const stepBack = (steps = 1): boolean => {
    if (traversing || steps < 1) return false;
    if (pendingOverlayStepBack) {
        queuedStepBack = Math.max(queuedStepBack, steps);
        return true;
    }
    traversing = true;
    traverseTimer = window.setTimeout(() => {
        traversing = false;
    }, 1000);
    window.history.go(-steps);
    return true;
};

export const isSteppingBack = () => traversing;

/**
 * Sent on window when the tab already showing is tapped again, with the view
 * in `detail.view`. The scroller has already gone to the top by then; a page
 * with levels of its own (Settings' categories on a phone) listens for it and
 * returns to its first one.
 */
export const TAB_RESELECT = 'app:tab-reselect';
