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
let overlayHistoryEvent = false;

let activeOverlayHandler: (() => boolean) | null = null;
let overlayBase: NavEntry | null = null;
let rootForwardGuard: 'acquiring' | 'borrowed' | null = null;
let forwardGuardTimer = 0;
let observedRootForward = false;
let pendingOverlayStepBack = false;
let overlayStepTimer = 0;
let bouncingOverlay = false;
let bounceTimer = 0;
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
    observedRootForward = false;
};

export const replaceNavEntry = (view: ViewKey, depth: number, cat?: string) => {
    window.history.replaceState({ hrtNav: 1, view, depth, cat } satisfies NavEntry, '');
    shownDepth = depth;
    shownOverlay = undefined;
};

const pushOverlayFromBase = (base: NavEntry | null) => {
    const target = base ?? { hrtNav: 1 as const, view: 'home' as ViewKey, depth: 0 };
    overlayBase = { hrtNav: 1, view: target.view, depth: target.depth, cat: target.cat, under: target.under };
    pushNavEntry(target.view, target.depth + 1, target.cat, target.under, 'quick-log');
};

type BrowserNavigation = {
    currentEntry: { index: number } | null;
    entries(): readonly { sameDocument: boolean; url: string | null }[];
};

const hasSameDocumentForward = () => {
    const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
    if (!navigation?.currentEntry) return observedRootForward;
    const next = navigation.entries()[navigation.currentEntry.index + 1];
    return next?.sameDocument && next.url === window.location.href;
};

// Older browsers can use a Forward route seen in this document. Discard
// that observation when leaving the document, since Forward can change.
window.addEventListener('pagehide', () => {
    observedRootForward = false;
});

const borrowForwardGuard = () => {
    rootForwardGuard = 'acquiring';
    forwardGuardTimer = window.setTimeout(() => {
        rootForwardGuard = null;
        if (activeOverlayHandler && navDepth() === 0) pushOverlayFromBase(overlayBase);
    }, 1000);
    window.history.forward();
};

const setOverlayBase = (entry: NavEntry | null) => {
    overlayBase = entry;
    if ((entry?.depth ?? 0) !== 0) return;
    // The existing next entry gives Back a same-document target. Borrow
    // that position for the sheet and leave its route state intact.
    if (hasSameDocumentForward()) borrowForwardGuard();
    else pushOverlayFromBase(entry);
};

const stepOffOverlay = () => {
    rootForwardGuard = null;
    pendingOverlayStepBack = true;
    overlayStepTimer = window.setTimeout(() => {
        pendingOverlayStepBack = false;
        queuedStepBack = 0;
    }, 1000);
    window.history.go(-1);
};

const bounceToOverlay = (delta: number) => {
    if (delta === 0) return;
    bouncingOverlay = true;
    bounceTimer = window.setTimeout(() => {
        bouncingOverlay = false;
        queuedStepBack = 0;
    }, 1000);
    window.history.go(delta);
};

/** The depth of the entry the latest popstate moved away from. */
export const depthLeft = () => leftDepth;

/**
 * Whether the latest popstate belongs exclusively to modal overlay history
 * handling (user Back/Forward intercepted by the overlay, an overlay close
 * pop, a bounce return, or either leg of stepping off a stale overlay entry).
 */
export const isOverlayHistoryEvent = () => overlayHistoryEvent;

export const isOverlayTraversing = () => pendingOverlayStepBack || bouncingOverlay || rootForwardGuard === 'acquiring';

// A step back lands a moment later, on popstate, and until it does the
// current entry still reads as the page being left. A second tap on a back
// arrow in that moment would step back again, and from one level down that
// leaves the app, so only one step is ever in flight. Registered here, before
// any component's listener, so it is cleared (and the depths above moved on)
// before they run. The timer only covers a step that never lands.
let traversing = false;
let traverseTimer = 0;
window.addEventListener('popstate', () => {
    const prevDepth = shownDepth;
    const prevOverlay = shownOverlay;
    const wasProgrammatic = traversing;
    const current = readNavEntry();
    traversing = false;
    window.clearTimeout(traverseTimer);
    leftDepth = prevDepth;
    shownDepth = navDepth();
    shownOverlay = current?.overlay;
    overlayHistoryEvent = false;
    if (shownDepth === 0 && prevDepth > 0 && !prevOverlay) observedRootForward = true;

    if (rootForwardGuard === 'acquiring') {
        window.clearTimeout(forwardGuardTimer);
        rootForwardGuard = null;
        overlayHistoryEvent = true;
        if (current?.depth === 1) {
            if (activeOverlayHandler) {
                // Remember the guard in memory. Forward still sees the page's original state.
                if (!current.overlay) rootForwardGuard = 'borrowed';
                shownOverlay = 'quick-log';
            } else {
                stepOffOverlay();
            }
        } else if (activeOverlayHandler && shownDepth === 0) {
            pushOverlayFromBase(overlayBase);
        }
        return;
    }

    // 1) Return leg of bouncing a user Back/Forward straight back to the active entry.
    if (bouncingOverlay) {
        bouncingOverlay = false;
        window.clearTimeout(bounceTimer);
        overlayHistoryEvent = true;
        if (rootForwardGuard === 'borrowed') {
            if (!activeOverlayHandler) {
                stepOffOverlay();
                return;
            }
            shownOverlay = 'quick-log';
        }
        if (queuedStepBack > 0) {
            const steps = queuedStepBack;
            queuedStepBack = 0;
            stepBack(steps);
        }
        return;
    }

    // 2) Return leg of popping our own root overlay entry or stepping off a stale Forward entry.
    if (pendingOverlayStepBack) {
        pendingOverlayStepBack = false;
        window.clearTimeout(overlayStepTimer);
        overlayHistoryEvent = true;
        if (activeOverlayHandler) {
            if (current?.overlay !== 'quick-log') setOverlayBase(current);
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

    // 3) Programmatic route navigation (e.g. a completed Weight save calling onBack()
    // behind an open Quick Log sheet): let the underlying page navigate normally
    // without dismissing the modal or discarding its draft.
    if (wasProgrammatic) {
        if (activeOverlayHandler && current?.overlay !== 'quick-log') {
            overlayBase = current;
            // Borrowing traverses asynchronously so the route listeners still
            // see the landed page during this popstate.
            if (current?.depth === 0 && observedRootForward) borrowForwardGuard();
        }
        return;
    }

    // 4) User browser Back/Forward while Quick Log is open.
    if (activeOverlayHandler) {
        overlayHistoryEvent = true;
        const delta = prevDepth - shownDepth;
        if (prevOverlay === 'quick-log') {
            // The root guard occupies the entry immediately ahead of the page.
            const dismissed = delta > 0 ? activeOverlayHandler() : false;
            if (rootForwardGuard === 'borrowed') {
                if (dismissed) rootForwardGuard = null;
                else bounceToOverlay(delta);
            } else if (!dismissed) {
                // Pending save, nested confirmation, or Forward: restore the exact active overlay entry.
                pushOverlayFromBase(overlayBase);
            }
            return;
        }
        // Quick Log did not push a guard onto this entry.
        // Bounce straight back to the exact departed entry before/while handling dismissal.
        bounceToOverlay(delta);
        if (delta > 0) {
            activeOverlayHandler();
        }
        return;
    }

    // 5) Browser Forward landed on a closed root Quick Log overlay entry; step back off it.
    if (current?.overlay === 'quick-log') {
        overlayHistoryEvent = true;
        stepOffOverlay();
    }
});

/**
 * Coordinates browser Back/Forward with a modal overlay without losing the
 * underlying page's draft or Forward stack:
 * - At depth > 0, avoids pushState so existing Forward branches and background
 *   programmatic route steps stay untouched, bouncing user Back/Forward straight
 *   back to the exact departed entry.
 * - At depth 0, uses the next same-document entry as a guard when available,
 *   otherwise pushes a guard so browser Back stays in the app.
 * `onBackPop` returns true when the overlay closed, or false when it stayed open
 * (e.g. a nested confirmation handled Back first, or a save is pending).
 */
export const acquireOverlayHistory = (onBackPop: () => boolean): (() => void) => {
    activeOverlayHandler = onBackPop;
    const current = readNavEntry();
    if (!isOverlayTraversing()) {
        if (current?.overlay === 'quick-log') {
            if (!overlayBase) overlayBase = { ...current, depth: Math.max(0, current.depth - 1), overlay: undefined };
        } else {
            setOverlayBase(current);
        }
    }
    return () => {
        if (activeOverlayHandler === onBackPop) {
            activeOverlayHandler = null;
            overlayBase = null;
        }
        if (!isOverlayTraversing() && shownDepth === 1 && shownOverlay === 'quick-log') {
            stepOffOverlay();
        }
    };
};

/** Go back `steps` entries, unless a step back is already on its way. Returns whether it went. */
export const stepBack = (steps = 1): boolean => {
    if (traversing || steps < 1) return false;
    if (isOverlayTraversing()) {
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
