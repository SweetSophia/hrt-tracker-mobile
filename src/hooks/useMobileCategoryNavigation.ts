import { useCallback, useEffect, useRef, useState } from 'react';
import {
    claimNavigationIntent,
    currentTraversalTarget,
    isLatestNavigationIntent,
    isOverlayActive,
    isOverlayHistoryEvent,
    isOverlayTraversing,
    isSteppingBack,
    OVERLAY_TRAVERSAL_STALLED,
    pushNavEntry,
    readNavEntry,
    replaceNavEntry,
    resumeFromRootBackstop,
    retryOverlayTarget,
    stepBack,
    TAB_RESELECT,
    type NavEntry,
    type OverlayTraversalStalledDetail,
    type TraversalTarget,
} from './navHistory';

export function useMobileCategoryNavigation<Cat extends string>(
    view: 'settings' | 'admin',
    categories: readonly Cat[],
    selectCat: (cat: Cat) => void,
    hiddenCategory?: Cat,
) {
    const mobileViewFromEntry = useCallback(
        (entry: NavEntry | null): Cat | 'list' => {
            const cat = entry?.view === view ? entry.cat : undefined;
            return categories.find(item => item === cat && item !== hiddenCategory) ?? 'list';
        },
        [categories, hiddenCategory, view],
    );
    const [mobileView, setMobileView] = useState(() => mobileViewFromEntry(readNavEntry()));
    const pending = useRef<{ cat: Cat; seq: number; target: TraversalTarget | null; retriedRoot?: boolean } | null>(
        null,
    );

    const openMobileCat = useCallback(
        (cat: Cat, entry: NavEntry) => {
            if (entry.cat) replaceNavEntry(view, entry.depth, cat);
            else pushNavEntry(view, entry.depth + 1, cat);
            selectCat(cat);
            setMobileView(cat);
        },
        [selectCat, view],
    );

    const enterMobileCat = (cat: Cat) => {
        if (isSteppingBack()) return;
        if (resumeFromRootBackstop() || isOverlayTraversing()) {
            const target = currentTraversalTarget();
            if (target?.entry && target.entry.view !== view) return;
            pending.current = { cat, seq: claimNavigationIntent(), target };
            return;
        }
        const entry = readNavEntry();
        if (entry?.view !== view || entry.overlay) return;
        claimNavigationIntent();
        openMobileCat(cat, entry);
    };

    const exitMobileCat = useCallback(() => {
        // During correction the browser cursor can be on the list while the category is still visible.
        const entry = currentTraversalTarget()?.entry ?? readNavEntry();
        if (entry?.view === view && entry.cat) stepBack();
        else setMobileView('list');
    }, [view]);

    useEffect(() => {
        const syncMobileView = (includeBackstop = false) => {
            const entry = readNavEntry();
            if (!entry || entry.overlay) return;
            if (entry.view === view && (includeBackstop || entry.depth >= 0)) {
                setMobileView(mobileViewFromEntry(entry));
            } else if (includeBackstop && entry.depth === -1) {
                setMobileView('list');
            }
        };
        const resumeMobileCat = () => {
            const next = pending.current;
            if (!next || isOverlayTraversing() || isSteppingBack()) return false;
            pending.current = null;
            if (!isLatestNavigationIntent(next.seq)) return false;
            const entry = readNavEntry();
            // The Admin list can be a root or a page inside Settings. Use the actual origin depth.
            if (
                entry?.view !== view ||
                entry.overlay ||
                entry.depth !== (next.target?.depth ?? 0) ||
                entry.cat !== next.target?.entry?.cat ||
                entry.under !== next.target?.entry?.under
            ) {
                return false;
            }
            openMobileCat(next.cat, entry);
            return true;
        };
        const onPop = () => {
            if (isOverlayHistoryEvent() && (isOverlayTraversing() || isSteppingBack())) return;
            if (!resumeMobileCat()) syncMobileView();
        };
        const onStalled = (event: Event) => {
            if (isOverlayTraversing() || isOverlayActive()) return;
            const next = pending.current;
            if (next && isLatestNavigationIntent(next.seq)) {
                const detail = (event as CustomEvent<OverlayTraversalStalledDetail>).detail;
                if (
                    readNavEntry()?.depth === -1 &&
                    !next.retriedRoot &&
                    retryOverlayTarget(next.target ?? detail?.target)
                ) {
                    next.retriedRoot = true;
                    return;
                }
                if (detail?.atDestination && resumeMobileCat()) return;
            }
            pending.current = null;
            syncMobileView(true);
        };
        const onReselect = (event: Event) => {
            const detail = (event as CustomEvent<{ view: string; seq?: number }>).detail;
            if (detail?.view !== view) return;
            if (pending.current && detail.seq !== undefined && detail.seq < pending.current.seq) return;
            pending.current = null;
            exitMobileCat();
        };
        window.addEventListener('popstate', onPop);
        window.addEventListener(OVERLAY_TRAVERSAL_STALLED, onStalled);
        window.addEventListener(TAB_RESELECT, onReselect);
        return () => {
            window.removeEventListener('popstate', onPop);
            window.removeEventListener(OVERLAY_TRAVERSAL_STALLED, onStalled);
            window.removeEventListener(TAB_RESELECT, onReselect);
        };
    }, [exitMobileCat, mobileViewFromEntry, openMobileCat, view]);

    return { mobileView, enterMobileCat, exitMobileCat };
}
