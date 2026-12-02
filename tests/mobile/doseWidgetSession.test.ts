import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachDoseWidgetEvents, createDoseWidgetPublisher } from '../../src/platform/doseWidgetPublisher';
import {
    DoseWidgetSession,
    type DoseWidgetBridge,
    type DoseWidgetReviewModel,
} from '../../src/platform/doseWidgetSession';
import type { DoseWidgetAction } from '../../src/utils/doseWidgets';

const action: DoseWidgetAction = { token: 'tile-tap', key: 'medication', slot: '2026-03-10T08:00', kind: 'log' };

function setup(overrides: Partial<DoseWidgetBridge> = {}) {
    const session = new DoseWidgetSession();
    const bridge = {
        isReady: () => true,
        isBlocked: () => false,
        describe: () => ({
            name: 'Example',
            day: '2026-03-10',
            scheduledTime: '08:00',
            needsReview: true,
            eventId: 'original',
        }),
        mutate: vi.fn<DoseWidgetBridge['mutate']>().mockResolvedValue('saved'),
        publishConfirmed: vi.fn(async () => {}),
        openEdit: vi.fn(),
        finish: vi.fn(async () => {}),
        onReview: vi.fn(),
        onNotice: vi.fn(),
        onSaving: vi.fn(),
    };
    session.connect({ ...bridge, ...overrides });
    return { session, bridge };
}

afterEach(() => vi.useRealTimers());

describe('launcher dose actions', () => {
    it('saves once and waits for the updated tile before returning home', async () => {
        const { session, bridge } = setup();
        await session.accept(action);
        await session.accept(action);
        expect(bridge.mutate).toHaveBeenCalledExactlyOnceWith({ key: action.key, slot: action.slot, kind: 'log' });
        expect(bridge.publishConfirmed).toHaveBeenCalledAfter(bridge.mutate);
        expect(bridge.finish).toHaveBeenCalledAfter(bridge.publishConfirmed);
        expect(bridge.finish).toHaveBeenCalledExactlyOnceWith(action.token, true);
    });

    it('reports a committed change accurately if the launcher cannot be refreshed', async () => {
        const { session, bridge } = setup({
            publishConfirmed: async () => {
                throw new Error('launcher unavailable');
            },
        });
        await session.accept(action);
        expect(bridge.mutate).toHaveBeenCalledOnce();
        expect(bridge.onNotice).toHaveBeenLastCalledWith('refresh');
        expect(bridge.finish).toHaveBeenCalledWith(action.token, false);
    });

    it('reviews a log that became overdue and records the actual earlier time for that slot', async () => {
        vi.useFakeTimers().setSystemTime(new Date(2026, 2, 10, 20, 10));
        const opened = Promise.withResolvers<DoseWidgetReviewModel>();
        const { session, bridge } = setup({
            onReview: review => {
                if (review) opened.resolve(review);
            },
        });
        bridge.mutate.mockResolvedValueOnce('review');
        const pending = session.accept(action);
        expect(await opened.promise).toMatchObject({ day: '2026-03-10', defaultTime: '08:00' });
        expect(session.record('21:15')).toBe(false);
        expect(session.record('09:17')).toBe(true);
        await pending;
        expect(bridge.mutate).toHaveBeenLastCalledWith({
            key: action.key,
            slot: action.slot,
            kind: 'record-earlier',
            takenAt: new Date(2026, 2, 10, 9, 17).getTime(),
        });
        expect(bridge.finish).toHaveBeenCalledExactlyOnceWith(action.token, true);
    });

    it.each(['close', 'skip'] as const)('handles %s for the earlier tile only', async decision => {
        const opened = Promise.withResolvers<void>();
        const { session, bridge } = setup({
            onReview: review => {
                if (review) opened.resolve();
            },
        });
        const pending = session.accept({ ...action, kind: 'review' });
        await opened.promise;
        session[decision]();
        await pending;
        if (decision === 'close') expect(bridge.mutate).not.toHaveBeenCalled();
        else
            expect(bridge.mutate).toHaveBeenCalledExactlyOnceWith({ key: action.key, slot: action.slot, kind: 'skip' });
    });

    it('opens only the exact existing event in the editor', async () => {
        const { session, bridge } = setup();
        await session.accept({ ...action, kind: 'edit', eventId: 'other' });
        expect(bridge.openEdit).not.toHaveBeenCalled();
        await session.accept({ ...action, token: 'second', kind: 'edit', eventId: 'original' });
        expect(bridge.openEdit).toHaveBeenCalledExactlyOnceWith('original');
        expect(bridge.mutate).not.toHaveBeenCalled();
    });

    it('releases a claimed tap when the listener is detached during the native read', async () => {
        const taking = Promise.withResolvers<void>();
        const result = Promise.withResolvers<{ action: DoseWidgetAction }>();
        const released = Promise.withResolvers<void>();
        const remove = vi.fn(async () => {});
        const finishAction = vi.fn(async () => {
            released.resolve();
        });
        const handle = vi.fn(async () => {});
        const detach = attachDoseWidgetEvents(
            {
                listen: async () => remove,
                takeAction: () => {
                    taking.resolve();
                    return result.promise;
                },
                finishAction,
            },
            handle,
            vi.fn(),
        );
        await taking.promise;
        detach();
        result.resolve({ action });
        await released.promise;
        expect(handle).not.toHaveBeenCalled();
        expect(finishAction).toHaveBeenCalledExactlyOnceWith({ token: action.token, returnToLauncher: false });
        expect(remove).toHaveBeenCalledOnce();
    });

    it('retries failed widget publications and preserves mode and language changes', async () => {
        const publish = vi.fn(async (_: string, _scope: string) => {}).mockRejectedValueOnce(new Error('busy'));
        const sender = createDoseWidgetPublisher(publish);
        await expect(sender.submit('English', 'first')).rejects.toThrow('busy');
        await Promise.all([
            sender.submit('English', 'first'),
            sender.submit('English', 'first'),
            sender.submit('Chinese', 'first'),
            sender.submit('Chinese', 'second'),
        ]);
        expect(publish.mock.calls).toEqual([
            ['English', 'first'],
            ['English', 'first'],
            ['Chinese', 'first'],
            ['Chinese', 'second'],
        ]);
    });
});
