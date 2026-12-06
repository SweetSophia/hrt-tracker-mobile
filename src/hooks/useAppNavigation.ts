import { getBackPort } from '../platform/back';
import { appBackOwners, connectBackNavigation } from '../application/backNavigation';
import type { UiSession } from './uiSession';
import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import type { ElementType } from 'react';
import { House, Log, Labs, Gear, Account, Shield, Users } from '../components/icons';
import { voteStatusAt } from '../../communityVote';
import { runViewMove, type ViewMove } from '../motion/viewMove';
import { useTranslation } from '../contexts/LanguageContext';
import { getCapabilities } from '../platform/runtime';
import {
    claimNavigationIntent,
    currentTraversalTarget,
    depthLeft,
    isLatestNavigationIntent,
    isOverlayActive,
    isOverlayHistoryEvent,
    isOverlayTraversing,
    isSteppingBack,
    navDepth,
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

export type ViewKey =
    | 'home'
    | 'share'
    | 'history'
    | 'lab'
    | 'lab-calibration'
    | 'lab-calibration-guide'
    | 'settings'
    | 'account'
    | 'admin'
    | 'sessions'
    | 'hrt-security'
    | 'f2f'
    | 'two-factor'
    | 'change-password'
    | 'delete-account'
    | 'edit-profile'
    | 'edit-avatar'
    | 'pk-params'
    | 'settings-hrt-mode'
    | 'settings-language'
    | 'settings-appearance'
    | 'settings-weight'
    | 'settings-age'
    | 'settings-export'
    | 'settings-import'
    | 'settings-transparency'
    | 'settings-credits'
    | 'settings-community'
    | 'settings-disclaimer'
    | 'settings-help'
    | 'settings-opsec'
    | 'settings-pk-viz'
    | 'settings-model'
    | 'settings-milk-tea'
    | 'settings-cat-states'
    | 'settings-simulator'
    | 'forecast'
    | 'supplies'
    | 'plan';

/**
 * Which top-level tab a view belongs to, so the sidebar and the bottom bar
 * both keep their section lit while a page inside it is open.
 */
const VIEW_TAB: Partial<Record<ViewKey, ViewKey>> = {
    forecast: 'home',
    plan: 'home',
    share: 'home',
    'lab-calibration': 'lab',
    'lab-calibration-guide': 'lab',
    'settings-hrt-mode': 'settings',
    'settings-language': 'settings',
    'settings-appearance': 'settings',
    'settings-weight': 'settings',
    'settings-age': 'settings',
    'settings-export': 'settings',
    'settings-import': 'settings',
    'settings-transparency': 'settings',
    'settings-opsec': 'settings',
    'settings-pk-viz': 'settings',
    'settings-model': 'settings',
    'settings-credits': 'settings',
    'settings-community': 'settings',
    'settings-disclaimer': 'settings',
    'settings-help': 'settings',
    'settings-milk-tea': 'settings',
    'settings-cat-states': 'settings',
    'settings-simulator': 'settings',
    'pk-params': 'settings',
    supplies: 'settings',
    sessions: 'account',
    'hrt-security': 'account',
    f2f: 'account',
    'two-factor': 'account',
    'change-password': 'account',
    'delete-account': 'account',
    'edit-profile': 'account',
    'edit-avatar': 'account',
};
export const tabForView = (view: ViewKey): ViewKey => VIEW_TAB[view] ?? view;

const availableView = (view: ViewKey): ViewKey =>
    !getCapabilities().remoteBackend &&
    (tabForView(view) === 'account' || ['admin', 'share', 'settings-transparency', 'settings-community'].includes(view))
        ? 'home'
        : view;

/**
 * Where Back leads from a page: its tab, as above. The admin area is a tab of
 * its own beside a wide screen's sidebar, but a phone opens it from Settings,
 * so opened from Settings it is a page of Settings and Back returns there.
 */
const parentOf = (view: ViewKey): ViewKey | undefined => (view === 'admin' ? 'settings' : VIEW_TAB[view]);

/**
 * Pages another tab's page also opens. Supplies lives under Settings, but the
 * Overview's running-low line opens it too, and opened from there it is a page
 * of the Overview: its tab stays lit and Back returns to the Overview, rather
 * than the jump landing on Settings, a tab nobody tapped.
 */
const ALSO_UNDER: Partial<Record<ViewKey, ViewKey>> = {
    supplies: 'home',
};

const VIEW_ORDER: ViewKey[] = [
    'home',
    'plan',
    'forecast',
    'share',
    'history',
    'lab',
    'lab-calibration',
    'lab-calibration-guide',
    'settings',
    'account',
    'sessions',
    'hrt-security',
    'f2f',
    'two-factor',
    'change-password',
    'delete-account',
    'edit-profile',
    'edit-avatar',
    'pk-params',
    'supplies',
    'settings-hrt-mode',
    'settings-language',
    'settings-appearance',
    'settings-weight',
    'settings-age',
    'settings-export',
    'settings-import',
    'settings-model',
    'settings-transparency',
    'settings-opsec',
    'settings-pk-viz',
    'settings-credits',
    'settings-community',
    'settings-disclaimer',
    'settings-help',
    'settings-milk-tea',
    'settings-cat-states',
    'settings-simulator',
    'admin',
];

type Direction = 'forward' | 'backward';
const directionOf = (from: ViewKey, to: ViewKey): Direction =>
    VIEW_ORDER.indexOf(to) >= VIEW_ORDER.indexOf(from) ? 'forward' : 'backward';

/** A sidebar destination. The badge is the quiet dot that marks an open vote. */
interface NavItem {
    id: string;
    label: string;
    icon: ElementType;
    badge?: boolean;
}

export interface NavigationSession {
    view: ViewKey;
    openedUnder: ViewKey | null;
}

type NavigationIntent = { kind: 'page' | 'tab'; view: ViewKey };
type OriginMatch = {
    view: ViewKey;
    depth: number;
    cat?: string;
    under?: ViewKey;
};
type PendingNavigation = (
    | (NavigationIntent & { origin?: OriginMatch; target?: TraversalTarget | null })
    | { kind: 'land'; view: ViewKey; direction: Direction; how: ViewMove; target?: TraversalTarget | null }
) & {
    seq?: number;
    retriedRoot?: boolean;
};

const matchesOrigin = (entry: NavEntry, origin: OriginMatch) =>
    availableView(entry.view) === origin.view &&
    entry.depth === origin.depth &&
    entry.cat === origin.cat &&
    entry.under === origin.under;

export const useAppNavigation = (user: any, session?: UiSession, onLeaveView?: () => void) => {
    const { t } = useTranslation();

    // --- State ---
    const [currentView, setCurrentView] = useState<ViewKey>(() => session?.getNavigation()?.view ?? 'home');
    const [transitionDirection, setTransitionDirection] = useState<Direction>('forward');
    // How the view on screen arrived, for browsers that animate it themselves
    // only on the page's side (see motion/viewMove.ts).
    const [move, setMove] = useState<ViewMove>('fade');
    // Set while a page from ALSO_UNDER is open under the other tab.
    const [openedUnder, setOpenedUnder] = useState<ViewKey | null>(() => session?.getNavigation()?.openedUnder ?? null);
    // Whether the funding vote still has an open door in the sidebar. It
    // closes on its own at the deadline, without waiting for a reload.
    const [voteOpen, setVoteOpen] = useState(() => voteStatusAt(Math.floor(Date.now() / 1000)) !== 'closed');
    useEffect(() => {
        const id = window.setInterval(() => {
            setVoteOpen(voteStatusAt(Math.floor(Date.now() / 1000)) !== 'closed');
        }, 60_000);
        return () => window.clearInterval(id);
    }, []);
    const mainScrollRef = useRef<HTMLElement>(null);
    // The latest accepted view, even while its transition is waiting to render.
    const viewRef = useRef<ViewKey>(currentView);
    const openedUnderRef = useRef<ViewKey | null>(openedUnder);
    // Back and Forward can both be accepted before either transition applies.
    const pendingViewUpdates = useRef(0);
    // How far down each page was when it was last left, and whether the move
    // under way goes back to one, so Back lands where you were, not at the top.
    const scrollTops = useRef<Partial<Record<ViewKey, number>>>({});
    const restoreScroll = useRef(false);
    // A link waiting for the actual entry, or a move waiting for the base.
    const pending = useRef<PendingNavigation | null>(null);

    // --- Actions ---
    const show = useCallback(
        (view: ViewKey, direction: Direction, restore: boolean, under?: ViewKey, how: ViewMove = 'fade') => {
            view = availableView(view);
            if (view !== viewRef.current) onLeaveView?.();
            under = under ? availableView(under) : undefined;
            const el = mainScrollRef.current;
            if (el) scrollTops.current[viewRef.current] = el.scrollTop;
            viewRef.current = view;
            openedUnderRef.current = under ?? null;
            restoreScroll.current = restore;
            pendingViewUpdates.current += 1;
            runViewMove(
                how,
                () => {
                    setTransitionDirection(direction);
                    setMove(how);
                    setOpenedUnder(under ?? null);
                    setCurrentView(view);
                    pendingViewUpdates.current -= 1;
                },
                // Inside a move the frame-later retry below comes too late:
                // the page is already on its way in. By here it has its
                // full height, so the scroll lands before the first frame.
                () => {
                    const top = scrollTops.current[view] ?? 0;
                    const page = mainScrollRef.current;
                    if (restore && page && page.scrollTop < top) page.scrollTop = top;
                },
            );
        },
        [onLeaveView],
    );

    // A fresh stack: the view's tab as the base entry, and the view above it
    // when it is a page inside that tab, so Back from it still has somewhere
    // to go. Only ever called with history at the base entry.
    const land = useCallback(
        (view: ViewKey, direction: Direction, how: ViewMove = 'fade') => {
            const tab = tabForView(view);
            replaceNavEntry(tab, 0);
            if (tab !== view) pushNavEntry(view, 1);
            show(view, direction, false, undefined, how);
        },
        [show],
    );

    // A jump between stacks waits for browser history to reach the base.
    const jump = useCallback(
        (view: ViewKey, direction: Direction, how: ViewMove = 'fade', seq?: number) => {
            const depth = navDepth();
            if (depth > 0 || isSteppingBack()) {
                onLeaveView?.();
                pending.current = { kind: 'land', view, direction, how, seq };
                stepBack(depth);
            } else {
                land(view, direction, how);
            }
        },
        [land, onLeaveView],
    );

    const follow = useCallback(
        ({ kind, view }: NavigationIntent, from: ViewKey, depth: number, seq?: number) => {
            view = availableView(view);
            if (kind === 'tab') {
                const intentSeq = seq ?? claimNavigationIntent();
                if (view !== from) {
                    jump(view, directionOf(from, view), 'none', intentSeq);
                } else {
                    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                    mainScrollRef.current?.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
                    window.dispatchEvent(new CustomEvent(TAB_RESELECT, { detail: { view, seq: intentSeq } }));
                }
                return;
            }

            if (view === from || isSteppingBack()) return;
            const intentSeq = seq ?? claimNavigationIntent();
            // A page's Back arrow traverses to its parent, keeping Forward intact.
            if (depth > 0 && parentOf(from) === view) {
                onLeaveView?.();
                stepBack();
                return;
            }
            if (parentOf(view) === from) {
                pushNavEntry(view, depth + 1);
                show(view, 'forward', false, undefined, 'push');
                return;
            }
            if (ALSO_UNDER[view] === from) {
                pushNavEntry(view, depth + 1, undefined, from);
                show(view, 'forward', false, from, 'push');
                return;
            }
            // A sibling page takes over the entry at the same level.
            if (depth > 0 && parentOf(view) !== undefined && parentOf(view) === parentOf(from)) {
                replaceNavEntry(view, depth);
                show(view, directionOf(from, view), false);
                return;
            }
            jump(view, directionOf(from, view), 'fade', intentSeq);
        },
        [jump, onLeaveView, show],
    );

    const startNavigation = (intent: NavigationIntent) => {
        const existingTarget = currentTraversalTarget();
        if (existingTarget || resumeFromRootBackstop()) {
            const seq = claimNavigationIntent();
            const target = existingTarget ?? currentTraversalTarget();
            const origin: OriginMatch | undefined =
                intent.kind === 'page'
                    ? target?.entry
                        ? {
                              view: availableView(target.entry.view),
                              depth: target.entry.depth,
                              cat: target.entry.cat,
                              under: target.entry.under,
                          }
                        : {
                              view: viewRef.current,
                              depth: target?.depth ?? 0,
                          }
                    : undefined;
            pending.current = { ...intent, seq, target, origin };
            return;
        }
        follow(intent, viewRef.current, navDepth());
    };

    const handleViewChange = (view: ViewKey) => startNavigation({ kind: 'page', view });
    const handleTabSelect = (view: ViewKey) => startNavigation({ kind: 'tab', view });

    const resuming = useRef(!!session?.getNavigation());
    useEffect(() => {
        session?.setNavigation({ view: currentView, openedUnder });
    }, [session, currentView, openedUnder]);

    // --- Effects ---
    useEffect(() => {
        const port = getBackPort();
        if (!port) return;
        return connectBackNavigation(
            port,
            appBackOwners,
            () => {
                if (isSteppingBack()) return true;
                if (isOverlayTraversing()) {
                    if (navDepth() > 1) {
                        onLeaveView?.();
                        stepBack();
                    }
                    return true;
                }
                if (navDepth() <= 0) return false;
                onLeaveView?.();
                stepBack();
                return true;
            },
            () => console.error('Android Back handling failed'),
        );
    }, [onLeaveView]);

    // The app always opens on the Overview. A reload part-way down a stack
    // finds its pages still in history, so step back to the base entry rather
    // than leave them there for Back to replay. `pending` also keeps this from
    // stepping back twice should it ever run twice (a remount, or Strict Mode).
    useEffect(() => {
        const returningToBase = resumeFromRootBackstop();
        if (resuming.current || pending.current) return;
        const depth = navDepth();
        if (returningToBase || depth > 0) {
            pending.current = { kind: 'land', view: 'home', direction: 'forward', how: 'none' };
            if (!returningToBase) stepBack(depth);
        } else {
            replaceNavEntry('home', 0);
        }
    }, []);

    useEffect(() => {
        const isOrphanedForward = (entry: NavEntry) => {
            const left = depthLeft();
            return entry.depth > left && parentOf(entry.view) !== viewRef.current && entry.under !== viewRef.current;
        };

        const reconcileToEntry = (entry: NavEntry | null) => {
            if (!entry || entry.overlay) return;
            if (entry.depth < 0) {
                const rootTab = openedUnderRef.current
                    ? tabForView(openedUnderRef.current)
                    : tabForView(viewRef.current);
                if (rootTab !== viewRef.current) {
                    show(rootTab, directionOf(viewRef.current, rootTab), true, undefined, 'pop');
                }
                return;
            }
            const targetView = availableView(entry.view);
            if (targetView === viewRef.current) return;
            // Same invariant as onPop: do not render an orphaned Forward entry
            // left over from a stack this tab replaced.
            if (isOrphanedForward(entry)) {
                stepBack(entry.depth - depthLeft());
                return;
            }
            const from = viewRef.current;
            const how: ViewMove =
                parentOf(from) === targetView || ALSO_UNDER[from] === targetView
                    ? 'pop'
                    : parentOf(targetView) === from || entry.under === from
                      ? 'push'
                      : 'fade';
            show(targetView, directionOf(from, targetView), true, entry.under, how);
        };

        const resumePending = (entry: NavEntry) => {
            const next = pending.current;
            if (!next) return false;
            if (next.seq !== undefined && !isLatestNavigationIntent(next.seq)) {
                pending.current = null;
                return false;
            }
            if (next.kind === 'page' && next.origin && !matchesOrigin(entry, next.origin)) {
                pending.current = null;
                return false;
            }
            if (next.kind === 'land' && entry.depth > 0) {
                stepBack(entry.depth);
                return true;
            }
            pending.current = null;
            if (next.kind === 'land') land(next.view, next.direction, next.how);
            else follow(next, availableView(entry.view), entry.depth, next.seq);
            return true;
        };

        const onStalled = (event: Event) => {
            const entry = readNavEntry();
            const detail = (event as CustomEvent<OverlayTraversalStalledDetail>).detail;
            const next = pending.current;
            if (isOverlayActive()) {
                // Keep the underlying page (and any unsaved draft) mounted while
                // Quick Log is still open; only step back off an orphaned Forward.
                if (entry && entry.depth >= 0 && !entry.overlay && isOrphanedForward(entry)) {
                    stepBack(entry.depth - depthLeft());
                }
                return;
            }
            if (!next) {
                reconcileToEntry(entry);
                return;
            }
            if (next.seq !== undefined && !isLatestNavigationIntent(next.seq)) {
                pending.current = null;
                reconcileToEntry(entry);
                return;
            }
            if (entry?.depth === -1 && !next.retriedRoot && retryOverlayTarget(next.target ?? detail?.target ?? null)) {
                next.retriedRoot = true;
                return;
            }
            if (detail?.atDestination && entry && entry.depth >= 0 && !entry.overlay && resumePending(entry)) {
                return;
            }
            pending.current = null;
            reconcileToEntry(entry);
        };

        const onPop = () => {
            if (isOverlayHistoryEvent() && (!pending.current || isOverlayTraversing() || isSteppingBack())) return;
            const entry = readNavEntry();
            if (!entry || entry.depth < 0 || entry.overlay) return;
            if (resumePending(entry)) return;
            if (entry.view === viewRef.current) return;
            // A Forward lands only on a page opened from the one showing. Any
            // other was left above the base entry before a tab took its place
            // (Overview > What-if, Back, then the History tab), so shown here
            // it would light its own tab while its back arrow led to this one.
            // Step back over it to where this Forward started.
            const left = depthLeft();
            if (entry.depth > left && parentOf(entry.view) !== viewRef.current && entry.under !== viewRef.current) {
                stepBack(entry.depth - left);
                return;
            }
            // Back up to the page this one was opened from, or Forward into one.
            const from = viewRef.current;
            const how: ViewMove =
                parentOf(from) === entry.view || ALSO_UNDER[from] === entry.view
                    ? 'pop'
                    : parentOf(entry.view) === from || entry.under === from
                      ? 'push'
                      : 'fade';
            show(entry.view, directionOf(from, entry.view), true, entry.under, how);
        };
        window.addEventListener('popstate', onPop);
        window.addEventListener(OVERLAY_TRAVERSAL_STALLED, onStalled);
        return () => {
            window.removeEventListener('popstate', onPop);
            window.removeEventListener(OVERLAY_TRAVERSAL_STALLED, onStalled);
        };
    }, [follow, land, show]);

    // The scroller is keyed on the view, so every page mounts at the top, which
    // is right for a page opened or a tab switched to. Coming back, the page
    // returns to where it was left. One that grows after its first layout (the
    // Overview's chart measures itself) gets a second try a frame later.
    useLayoutEffect(() => {
        const el = mainScrollRef.current;
        if (!el || !restoreScroll.current) return;
        restoreScroll.current = false;
        const top = scrollTops.current[currentView] ?? 0;
        el.scrollTop = top;
        if (el.scrollTop < top)
            requestAnimationFrame(() => {
                el.scrollTop = top;
            });
    }, [currentView]);

    // --- Derived Data ---
    const navItems: NavItem[] = [
        { id: 'home', label: t('nav.home'), icon: House },
        { id: 'history', label: t('nav.history'), icon: Log },
        { id: 'lab', label: t('nav.lab'), icon: Labs },
        { id: 'settings', label: t('nav.settings'), icon: Gear },
        ...(getCapabilities().remoteBackend ? [{ id: 'account', label: t('nav.account'), icon: Account }] : []),
    ];

    // The funding vote is a page of Settings, but while ballots are open it
    // gets a door of its own. The dot goes when the box closes with it. A
    // first-party build has no remote vote, so that door stays shut there.
    if (getCapabilities().remoteBackend && voteOpen) {
        navItems.push({ id: 'settings-community', label: t('settings.community'), icon: Users, badge: true });
    }

    if (getCapabilities().remoteBackend && user?.isAdmin) {
        navItems.push({ id: 'admin', label: t('nav.admin'), icon: Shield });
    }

    return {
        currentView,
        isViewActive: (view: ViewKey) =>
            currentView === view && viewRef.current === view && pendingViewUpdates.current === 0 && !isSteppingBack(),
        hasPendingNavigation: () => pending.current !== null,
        /** The tab to light: the view's own, or the one it was opened under. */
        currentTab: openedUnder ? tabForView(openedUnder) : tabForView(currentView),
        transitionDirection,
        move,
        handleViewChange,
        handleTabSelect,
        mainScrollRef,
        navItems,
    };
};
