import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordController } from '../../src/application/recordController';
import { Ester, Route } from '../../src/domain/types';
import { attachDoseWidgetEvents, createDoseWidgetPublisher } from '../../src/platform/doseWidgetPublisher';
import {
    DoseWidgetSession,
    type DoseWidgetBridge,
    type DoseWidgetReviewModel,
} from '../../src/platform/doseWidgetSession';
import { WebRecordStore } from '../../src/platform/web/recordStore';
import { planWidgetMutation } from '../../src/records/widgetCommands';
import { widgetKey, type DoseWidgetAction } from '../../src/utils/doseWidgets';
import { draftToItem, freshDraft } from '../../src/utils/plan';
import { MemoryStorage } from '../memoryStorage';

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
        finish: vi.fn<DoseWidgetBridge['finish']>().mockResolvedValue(undefined),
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

    it('can acknowledge a reclaimed token without writing the committed dose again', async () => {
        const { session, bridge } = setup();
        const cause = new Error('activity paused');
        bridge.finish.mockRejectedValueOnce(cause);
        await expect(session.accept(action)).rejects.toMatchObject({ token: action.token, cause });
        expect(bridge.onNotice).toHaveBeenLastCalledWith('refresh');
        await session.accept(action);
        await session.accept(action);
        expect(bridge.onNotice.mock.calls).toEqual([[null], ['refresh'], [null]]);
        expect(bridge.mutate).toHaveBeenCalledTimes(1);
        expect(bridge.publishConfirmed).toHaveBeenCalledTimes(1);
        expect(bridge.finish.mock.calls).toEqual([
            [action.token, true],
            [action.token, true],
        ]);
    });

    it.each(['stale token', 'background publication'] as const)(
        'preserves a newer notice from a %s when an earlier acknowledgement succeeds',
        async source => {
            const { session, bridge } = setup();
            const retry = Promise.withResolvers<void>();
            bridge.finish.mockRejectedValueOnce(new Error('activity paused')).mockReturnValueOnce(retry.promise);
            await expect(session.accept(action)).rejects.toThrow();
            const pending = session.accept(action);
            if (source === 'stale token') {
                bridge.mutate.mockResolvedValueOnce('stale');
                await session.accept({ ...action, token: 'second' });
            } else {
                session.reportUnavailable();
            }
            const notices = [...bridge.onNotice.mock.calls];
            expect(notices.at(-1)).toEqual([source === 'stale token' ? 'stale' : 'unavailable']);
            retry.resolve();
            await pending;
            expect(bridge.onNotice.mock.calls).toEqual(notices);
        },
    );

    it('keeps the newer completion when an older native reply rejects late', async () => {
        const { session, bridge } = setup();
        const firstReply = Promise.withResolvers<void>();
        bridge.finish.mockReturnValueOnce(firstReply.promise);
        const first = session.accept(action);
        await vi.waitFor(() => expect(bridge.finish).toHaveBeenCalledWith(action.token, true));

        const next = { ...action, token: 'next' };
        bridge.mutate.mockResolvedValueOnce('stale');
        await session.accept(next);
        const cause = new Error('old bridge reply lost');
        firstReply.reject(cause);
        await expect(first).rejects.toMatchObject({ token: action.token, cause });
        await session.accept(next);
        expect(bridge.onNotice.mock.calls).toEqual([[null], ['stale']]);
        expect(bridge.finish.mock.calls).toEqual([
            [action.token, true],
            [next.token, false],
        ]);
        expect(bridge.mutate).toHaveBeenCalledTimes(2);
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
        expect(session.record('21:15')).toBe('invalid');
        expect(session.record('09:17')).toBe('accepted');
        expect(session.record('09:17')).toBe('inactive');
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

    it.each([
        { published: true, returnToLauncher: true },
        { published: false, returnToLauncher: false },
    ])('drains a saved dose exactly once with published=$published', async ({ published, returnToLauncher }) => {
        const now = new Date('2026-03-10T08:05').getTime();
        const item = draftToItem(
            { ...freshDraft(Route.oral, Ester.E2), clockTimes: ['08:00'] },
            'plan',
            undefined,
            now,
        )!;
        const tap = { ...action, key: widgetKey('transfem', item) };
        const storage = new MemoryStorage();
        storage.setItem('hrt-plan', JSON.stringify([item]));
        const records = new RecordController(new WebRecordStore(storage, 'offline'));
        await records.activate({ backend: 'offline', owner: 'local', mode: 'transfem' });
        const eventId = 'c4e3bfec-abcf-41fe-be82-ea90baa49b1e';

        let queued: DoseWidgetAction | null = tap;
        let claimed: string | null = null;
        const finishAction = vi
            .fn(async ({ token }: { token: string; returnToLauncher: boolean }) => {
                expect(token).toBe(claimed);
                queued = null;
                claimed = null;
            })
            .mockRejectedValueOnce(new Error('bridge paused'))
            .mockRejectedValueOnce(new Error('still paused'));
        const { session, bridge } = setup({
            finish: (token, returnToLauncher) => finishAction({ token, returnToLauncher }),
        });
        bridge.mutate.mockImplementation(async mutation => {
            const receipt = await records.dispatch(ctx => planWidgetMutation(ctx, mutation, eventId, now));
            return receipt.result;
        });
        if (!published) bridge.publishConfirmed.mockRejectedValueOnce(new Error('snapshot unavailable'));
        const handle = vi.fn((entry: DoseWidgetAction) => session.accept(entry));
        const report = vi.fn();
        let signal!: () => void;
        const detach = attachDoseWidgetEvents(
            {
                listen: async callback => {
                    signal = callback;
                    return async () => {};
                },
                takeAction: async () => {
                    if (claimed || !queued) return { action: null };
                    claimed = queued.token;
                    return { action: queued };
                },
                finishAction,
            },
            handle,
            report,
        );
        try {
            await vi.waitFor(() => expect(finishAction).toHaveBeenCalledTimes(2));
            expect(claimed).toBe(tap.token);
            expect(bridge.onNotice).toHaveBeenLastCalledWith('refresh');
            signal();
            await vi.waitFor(() => expect(queued).toBeNull());
            expect(finishAction.mock.calls.map(([input]) => input)).toEqual(
                Array(3).fill({ token: tap.token, returnToLauncher }),
            );
            expect(handle).toHaveBeenCalledExactlyOnceWith(tap);
            expect(bridge.mutate).toHaveBeenCalledExactlyOnceWith({ kind: 'log', key: tap.key, slot: tap.slot });
            expect(JSON.parse(storage.getItem('hrt-events')!)).toMatchObject([{ id: eventId }]);
            expect(JSON.parse(storage.getItem('hrt-plan')!)[0].outcomes).toMatchObject([{ slot: tap.slot, eventId }]);
            expect(bridge.publishConfirmed).toHaveBeenCalledOnce();
            expect(bridge.onNotice.mock.calls).toEqual(published ? [[null], ['refresh'], [null]] : [['refresh']]);
            expect(report).not.toHaveBeenCalled();
        } finally {
            detach();
        }
    });

    it('releases an unrelated handler failure in the app and drains the next action', async () => {
        const next = { ...action, token: 'second' };
        const takeAction = vi
            .fn()
            .mockResolvedValueOnce({ action })
            .mockResolvedValueOnce({ action: next })
            .mockResolvedValue({ action: null });
        const finishAction = vi.fn(async (_input: { token: string; returnToLauncher: boolean }) => {});
        const { session, bridge } = setup({
            finish: (token, returnToLauncher) => finishAction({ token, returnToLauncher }),
        });
        const error = new Error('unexpected handler failure');
        const handle = vi.fn((entry: DoseWidgetAction) => session.accept(entry)).mockRejectedValueOnce(error);
        const report = vi.fn();
        const detach = attachDoseWidgetEvents(
            { listen: async () => async () => {}, takeAction, finishAction },
            handle,
            report,
        );
        try {
            await vi.waitFor(() => expect(takeAction).toHaveBeenCalledTimes(3));
            expect(report).toHaveBeenCalledExactlyOnceWith(error);
            expect(finishAction.mock.calls).toEqual([
                [{ token: action.token, returnToLauncher: false }],
                [{ token: next.token, returnToLauncher: true }],
            ]);
            expect(bridge.mutate).toHaveBeenCalledOnce();
        } finally {
            detach();
        }
    });
});
