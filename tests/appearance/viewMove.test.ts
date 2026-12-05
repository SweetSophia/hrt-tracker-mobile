import { afterEach, describe, expect, it, vi } from 'vitest';
import { runViewMove } from '../../src/motion/viewMove';

function transitionDocument(canSkip = true) {
    const root = { dataset: {} as { move?: string } };
    const transitions: { update: () => void; finish: () => void; skipTransition: ReturnType<typeof vi.fn> }[] = [];
    const startViewTransition = (update: () => void) => {
        let finish!: () => void;
        const finished = new Promise<void>(resolve => {
            finish = resolve;
        });
        const skipTransition = vi.fn();
        transitions.push({ update, finish, skipTransition });
        return canSkip ? { finished, skipTransition } : { finished };
    };
    vi.stubGlobal('document', { documentElement: root, startViewTransition });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    return { root, transitions };
}

afterEach(() => vi.unstubAllGlobals());

describe('overlapping view moves', () => {
    it('applies accepted views once in order when a tab interrupts a pending push', () => {
        const { root, transitions } = transitionDocument();
        const views: string[] = [];
        const settle = vi.fn();
        runViewMove('push', () => views.push('appearance'), settle);
        runViewMove('none', () => views.push('overview'));
        // A skipped native transition still delivers its update callback.
        transitions[0].update();
        expect(views).toEqual(['appearance', 'overview']);
        expect(transitions[0].skipTransition).toHaveBeenCalledOnce();
        expect(settle).not.toHaveBeenCalled();
        expect(root.dataset.move).toBeUndefined();
    });

    it('holds both animated updates until the browser delivers each one', () => {
        const { transitions } = transitionDocument(false);
        const views: string[] = [];
        runViewMove('pop', () => views.push('settings'));
        runViewMove('push', () => views.push('export'));
        expect(views).toEqual([]);
        transitions[0].update();
        expect(views).toEqual(['settings']);
        transitions[1].update();
        expect(views).toEqual(['settings', 'export']);
        transitions[1].finish();
    });

    it('drains earlier accepted moves once if the newer animated callback arrives first', () => {
        const { transitions } = transitionDocument();
        const views: string[] = [];
        runViewMove('pop', () => views.push('settings'));
        runViewMove('push', () => views.push('export'));
        expect(views).toEqual([]);
        transitions[1].update();
        transitions[0].update();
        expect(views).toEqual(['settings', 'export']);
        transitions[1].finish();
    });

    it('keeps the newer animation and its scroll restoration when an older move finishes', async () => {
        const { root, transitions } = transitionDocument();
        const views: string[] = [];
        runViewMove('push', () => views.push('first'));
        transitions[0].update();
        runViewMove(
            'push',
            () => views.push('second'),
            () => views.push('settled'),
        );
        transitions[0].finish();
        await Promise.resolve();
        expect(root.dataset.move).toBe('push');
        transitions[1].update();
        transitions[1].finish();
        await Promise.resolve();
        expect(views).toEqual(['first', 'second', 'settled']);
        expect(root.dataset.move).toBeUndefined();
    });

    it('honors a new reduced-motion preference while a pop is waiting to render', () => {
        const { transitions } = transitionDocument();
        const views: string[] = [];
        runViewMove('pop', () => views.push('settings'));
        vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
        runViewMove('push', () => views.push('appearance'));
        transitions[0].update();
        expect(transitions).toHaveLength(1);
        expect(views).toEqual(['settings', 'appearance']);
    });
});
