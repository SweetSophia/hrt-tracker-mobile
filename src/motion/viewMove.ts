import { flushSync } from 'react-dom';

/**
 * How one view gives way to the next (motion.css, "pages"): `push` into a
 * page from the one above it and `pop` back up animate. `fade` (across, to a
 * sibling page or another tab's page) and `none` (a tab chosen from a menu)
 * just show the new page: nothing was entered or left, and a cross-fade
 * between two pages reads as a flash.
 */
export type ViewMove = 'push' | 'pop' | 'fade' | 'none';

type ViewTransitionLike = {
    finished: Promise<void>;
    ready?: Promise<void>;
    updateCallbackDone?: Promise<void>;
    skipTransition?: () => void;
    types?: { add: (type: string) => void };
};

type ViewTransitionDocument = Document & {
    startViewTransition?: (update: () => void | Promise<void>) => ViewTransitionLike;
};

/** Whether the browser animates moves itself. Elsewhere the arriving page
 *  plays its half of the move on its own (.view-in-* in motion.css). */
export const supportsViewTransitions =
    typeof document !== 'undefined' && typeof (document as ViewTransitionDocument).startViewTransition === 'function';

type PendingMove = { apply: () => void; transition?: ViewTransitionLike };
const pendingMoves = new Set<PendingMove>();
let activeMove: PendingMove | undefined;

function applyPendingMoves(through?: PendingMove) {
    for (const move of pendingMoves) {
        pendingMoves.delete(move);
        move.apply();
        if (move === through) break;
    }
}

/**
 * Applies a change of view as a move at the root level so the atmospheric
 * canvas, blurred glass surfaces, and floating chrome stay composited across
 * every frame without solid-color flashes or backdrop-root resets. With
 * reduced motion, or without view transitions, the change just happens.
 * `settle` runs once the arriving page has rendered in full inside the move
 * (a chart that measures itself has grown), for a scroll that needs the
 * page's final height to land.
 */
export function runViewMove(move: ViewMove, apply: () => void, settle?: () => void): void {
    const doc = document as ViewTransitionDocument;
    if (
        (move !== 'push' && move !== 'pop') ||
        !doc.startViewTransition ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
        if (activeMove) {
            activeMove.transition?.skipTransition?.();
            activeMove = undefined;
            delete doc.documentElement.dataset.move;
        }
        applyPendingMoves();
        apply();
        return;
    }
    const root = document.documentElement;
    root.dataset.move = move;
    const request: PendingMove = { apply };
    pendingMoves.add(request);
    activeMove = request;
    const transition = doc.startViewTransition(() => {
        // Back and Forward can both be accepted while the outgoing form is
        // still mounted. Keep it mounted until an update is delivered. A
        // skipped callback may arrive late, so commit in acceptance order.
        if (!pendingMoves.has(request)) return;
        flushSync(() => applyPendingMoves(request));
        if (activeMove === request) settle?.();
    });
    // Skipping the animation rejects ready even when the update succeeds.
    void transition.ready?.catch(() => undefined);
    // Both native promises can reject for one callback failure. Report the
    // original exception once, including on engines with lazy promises.
    void (transition.updateCallbackDone ?? transition.finished).catch(error => window.reportError(error));
    request.transition = transition;
    function clear() {
        if (activeMove !== request) return;
        activeMove = undefined;
        delete root.dataset.move;
    }
    transition.types?.add(move);
    void transition.finished.then(clear, clear);
}
