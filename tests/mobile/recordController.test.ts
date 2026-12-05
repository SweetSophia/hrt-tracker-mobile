import { assert, expect, it, vi } from 'vitest';
import { RecordController } from '../../src/application/recordController';
import { Ester, Route } from '../../src/domain/types';
import { planEdit, planItemSave, planOccurrenceEdit, readRecordState } from '../../src/records/commands';
import { planWidgetMutation } from '../../src/records/widgetCommands';
import { quickWidgetUndo, widgetKey } from '../../src/utils/doseWidgets';
import { draftToItem, freshDraft } from '../../src/utils/plan';
import { quickLogSlot } from '../../src/utils/quickDoseWidget';
import {
    StaleRevisionError,
    type RecordStore,
    type StoreChange,
    type StoreSnapshot,
    type StoreSnapshots,
} from '../../src/platform/contracts';
import { planRecordOperation, type RecordContext } from '../../src/records';
import {
    namespacesFor,
    PREFERENCES_NAMESPACE,
    recordNamespace,
    validateChange,
    type RecordScope,
} from '../../src/records/scope';
import { nsFor } from '../../src/utils/backupState';

const scope: RecordScope = { backend: 'offline', owner: 'local', mode: 'transfem' };
const defer = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => {
        resolve = done;
    });
    return { promise, resolve };
};

/** Test double only: atomic CAS semantics, explicit fault/delay injection. */
class TestStore implements RecordStore {
    data = new Map<string, StoreSnapshot>();
    initialize = vi.fn(async () => {});
    read = vi.fn(async (namespace: string): Promise<StoreSnapshot> =>
        structuredClone(this.data.get(namespace) ?? { revision: 0, entries: {} }),
    );
    commit = vi.fn(async (changes: readonly StoreChange[]): Promise<StoreSnapshots> => {
        const next: Record<string, StoreSnapshot> = {};
        for (const change of changes) {
            validateChange(change);
            const current = this.data.get(change.namespace) ?? { revision: 0, entries: {} };
            if (current.revision !== change.expectedRevision) throw new StaleRevisionError();
            if (Object.hasOwn(next, change.namespace)) throw new Error('Duplicate namespace');
            const entries = { ...current.entries, ...change.puts };
            for (const key of change.removes) delete entries[key];
            next[change.namespace] = {
                revision: current.revision + (Object.keys(change.puts).length || change.removes.length ? 1 : 0),
                entries,
            };
        }
        for (const [namespace, snapshot] of Object.entries(next)) this.data.set(namespace, snapshot);
        return structuredClone(next);
    });
}
const increment = (context: Parameters<typeof planRecordOperation>[0]) =>
    planRecordOperation(context, storage => {
        const key = nsFor(context.scope.owner, 'weight');
        const value = Number(storage.getItem(key) ?? 70) + 1;
        storage.setItem(key, String(value));
        return value;
    });
const weight = (controller: RecordController) => {
    const state = controller.getState();
    if (state.status !== 'ready') return undefined;
    return state.snapshots[recordNamespace(state.scope)].entries[nsFor(state.scope.owner, 'weight')];
};

it('deduplicates StrictMode activation and never writes before hydration finishes', async () => {
    const store = new TestStore();
    const gate = defer();
    store.initialize.mockImplementationOnce(() => gate.promise);
    const controller = new RecordController(store);
    const first = controller.activate(scope);
    const second = controller.activate({ ...scope });
    expect(controller.getState().status).toBe('loading');
    await expect(controller.dispatch(increment)).rejects.toThrow(/ready/);
    await vi.waitFor(() => expect(store.initialize).toHaveBeenCalledTimes(1));
    expect(store.read).not.toHaveBeenCalled();
    gate.resolve();
    await Promise.all([first, second]);
    expect(store.read).toHaveBeenCalledTimes(2);
    expect(store.commit).not.toHaveBeenCalled();
    expect(weight(controller)).toBeUndefined();
});

it('gives a refreshed record scope a new identity even when the owner and mode stay the same', async () => {
    const controller = new RecordController(new TestStore());
    await controller.activate(scope);
    const first = controller.getState();
    assert(first.status === 'ready');
    const refresh = controller.refresh();
    expect(controller.getState().status).toBe('loading');
    await refresh;
    const second = controller.getState();
    assert(second.status === 'ready');
    expect(second.scope).toEqual(first.scope);
    expect(second.scope).not.toBe(first.scope);
});

it('serializes two launcher taps and an Overview tap against the same dated occurrence', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const now = new Date('2026-03-05T08:15:00').getTime();
    const slot = '2026-03-05T08:00';
    const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), clockTimes: ['08:00'] }, 'plan', undefined, now)!;
    await controller.dispatch(ctx => planEdit(ctx, { kind: 'plan', action: 'upsert', records: [item] }, now));
    const tap = { kind: 'log', key: widgetKey(scope.mode, item), slot } as const;
    const [first, second, overview] = await Promise.all([
        controller.dispatch(ctx => planWidgetMutation(ctx, tap, 'first-widget', now)),
        controller.dispatch(ctx => planWidgetMutation(ctx, tap, 'second-widget', now)),
        controller.dispatch(ctx =>
            planOccurrenceEdit(
                ctx,
                item.id,
                slot,
                {
                    kind: 'take',
                    eventId: 'overview-event',
                    removalId: 'removal',
                },
                now,
            ),
        ),
    ]);
    expect([first.result, second.result, overview.result]).toEqual(['saved', 'stale', null]);
    const records = store.data.get(recordNamespace(scope))!.entries;
    expect(JSON.parse(records['hrt-events']).map((event: { id: string }) => event.id)).toEqual(['first-widget']);
    expect(JSON.parse(records['hrt-plan'])[0].outcomes).toHaveLength(1);
});

it.each([
    { scenario: 'a Quick Log creates a receipt', widgetAction: 'log', medicationEdit: {}, keepsReceipt: true },
    { scenario: 'a Quick Log clears a receipt', widgetAction: 'undo', medicationEdit: {}, keepsReceipt: false },
    {
        scenario: 'a Quick Log races an edit to the route',
        widgetAction: 'log',
        medicationEdit: { route: Route.sublingual },
        keepsReceipt: false,
    },
    {
        scenario: 'a Quick Log races an edit to the medication',
        widgetAction: 'log',
        medicationEdit: { ester: Ester.CPA },
        keepsReceipt: false,
    },
] as const)('saves an open plan draft when $scenario', async ({ widgetAction, medicationEdit, keepsReceipt }) => {
    const store = new TestStore();
    const controller = new RecordController(store);
    const now = new Date('2026-03-05T08:15:00').getTime();
    const draft = { ...freshDraft(Route.oral, Ester.E2), freq: 'd1' };
    const item = draftToItem(draft, 'plan', undefined, now)!;
    const key = widgetKey(scope.mode, item);
    const eventId = 'widget-dose';
    const namespace = recordNamespace(scope);
    await controller.activate(scope);
    await controller.dispatch(ctx => planItemSave(ctx, item, now));
    if (widgetAction === 'undo') {
        const logged = await controller.dispatch(ctx =>
            planWidgetMutation(
                ctx,
                { kind: 'log', key, slot: quickLogSlot(now, ctx.snapshots[namespace].revision) },
                eventId,
                now,
            ),
        );
        expect(logged.result).toBe('saved');
    }

    const before = controller.getState();
    assert(before.status === 'ready');
    const original = readRecordState(before).plan[0];
    const edited = draftToItem({ ...draft, ...medicationEdit, dose: '3' }, item.id, original, now + 2)!;
    const widget = controller.dispatch(ctx =>
        planWidgetMutation(
            ctx,
            { kind: widgetAction, key, slot: quickLogSlot(now + 1, before.snapshots[namespace].revision), eventId },
            eventId,
            now + 1,
        ),
    );
    const save = controller.dispatch(ctx => planItemSave(ctx, edited, now + 2));
    const [mutated, saved] = await Promise.all([widget, save]);
    expect(mutated.result).toBe('saved');
    expect(saved.active).toBe(true);

    const confirmed = controller.getState();
    assert(confirmed.status === 'ready');
    const { plan, events } = readRecordState(confirmed);
    expect(plan[0]).toMatchObject({ route: edited.route, ester: edited.ester, doseMG: 3 });
    expect(events.map(event => event.id)).toEqual(widgetAction === 'undo' ? [] : [eventId]);
    const expectedReceipt = keepsReceipt ? eventId : undefined;
    expect(plan[0].quickWidgetUndo?.eventId).toBe(expectedReceipt);
    expect(quickWidgetUndo(plan[0], events, now + 2)?.event.id).toBe(expectedReceipt);
});

it.each(['initialize', 'read'] as const)(
    'recovers from %s failure without hiding it or writing defaults',
    async operation => {
        const store = new TestStore();
        store[operation].mockRejectedValueOnce(new Error('synthetic failure'));
        const controller = new RecordController(store);
        await expect(controller.activate(scope)).rejects.toThrow('synthetic failure');
        expect(controller.getState().status).toBe('error');
        expect(store.commit).not.toHaveBeenCalled();
        await controller.activate(scope);
        expect(controller.getState().status).toBe('ready');
    },
);

it.each(['unit', 'route', 'medication', 'placement'] as const)(
    'rejects an adjusted dose when the queued plan update changes its %s',
    async change => {
        const day = '2026-03-05';
        const now = new Date(`${day}T08:00:00`).getTime();
        const original = {
            ...draftToItem(
                {
                    ...freshDraft(Route.patchApply, Ester.E2),
                    freq: 'd1',
                    clockTimes: ['07:15'],
                    replacePreviousPatch: true,
                },
                'patch',
                undefined,
                now,
            )!,
            doseMG: 2,
            extras: {},
            ...(change === 'placement' && { schedule: undefined }),
        };
        const revised = {
            ...original,
            ...(change === 'unit' && { doseMG: 0, extras: { releaseRateUGPerDay: 100 } }),
            ...(change === 'route' && { route: Route.gel }),
            ...(change === 'medication' && { ester: Ester.T }),
            ...(change === 'placement' && {
                schedule: [
                    { effectiveOn: day, firstDay: '2026-03-06', everyDays: 1, timesPerDay: 1, clockTimes: ['07:15'] },
                ],
            }),
        };
        const previous = {
            id: 'previous-patch',
            route: Route.patchApply,
            ester: Ester.E2,
            extras: { releaseRateUGPerDay: 100 },
            doseMG: 0,
            timeH: now / 3600000 - 24,
        };
        const namespace = recordNamespace(scope);
        const store = new TestStore();
        store.data.set(namespace, {
            revision: 1,
            entries: { 'hrt-plan': JSON.stringify([original]), 'hrt-events': JSON.stringify([previous]) },
        });
        const controller = new RecordController(store);
        await controller.activate(scope);

        const gate = defer();
        const update = controller.dispatch(
            context => planEdit(context, { kind: 'plan', action: 'upsert', records: [revised] }, now),
            () => gate.promise,
        );
        const slot = `${day}T07:15`;
        const take = controller.dispatch(context =>
            planOccurrenceEdit(
                context,
                original.id,
                change === 'placement' ? null : slot,
                {
                    kind: 'take',
                    eventId: 'new',
                    removalId: 'remove',
                    adjustment: {
                        amount: 1.5,
                        unit: 'mg',
                        route: original.route,
                        ester: original.ester,
                        placement:
                            change === 'placement'
                                ? { kind: 'untimed' }
                                : { kind: 'slot', slot, id: JSON.stringify([original.id, slot]) },
                    },
                },
                now,
            ),
        );
        gate.resolve();
        await update;
        expect((await take).result).toBeNull();
        const { entries } = await store.read(namespace);
        expect(JSON.parse(entries['hrt-events'])).toEqual([previous]);
        expect(JSON.parse(entries['hrt-plan'])).toEqual([revised]);
    },
);

it('serializes rapid edits against the last committed snapshot without optimistic publication', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const gate = defer();
    const commit = store.commit.getMockImplementation()!;
    store.commit.mockImplementationOnce(async changes => {
        await gate.promise;
        return commit(changes);
    });
    const first = controller.dispatch(increment);
    const second = controller.dispatch(increment);
    await vi.waitFor(() => expect(store.commit).toHaveBeenCalledTimes(1));
    expect(weight(controller)).toBeUndefined();
    gate.resolve();
    expect(await first).toEqual({ result: 71, active: true });
    expect(await second).toEqual({ result: 72, active: true });
    expect(weight(controller)).toBe('72');
    expect(store.commit.mock.calls[1][0][0].expectedRevision).toBe(1);
});

it('waits for pre-commit work on the queued revision before writing the record', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const gate = defer();
    const beforeCommit = vi.fn((context: RecordContext) => {
        expect(context.snapshots[recordNamespace(scope)].revision).toBe(1);
        return gate.promise;
    });

    const first = controller.dispatch(increment);
    const guarded = controller.dispatch(increment, beforeCommit);
    await first;
    await vi.waitFor(() => expect(beforeCommit).toHaveBeenCalledOnce());
    expect(store.commit).toHaveBeenCalledOnce();
    expect(weight(controller)).toBe('71');

    gate.resolve();
    expect(await guarded).toEqual({ result: 72, active: true });
    expect(store.commit.mock.calls[1][0][0].expectedRevision).toBe(1);
});

it('keeps saved records and allows later writes if pre-commit work fails', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    await expect(controller.dispatch(increment)).resolves.toEqual({ result: 71, active: true });

    await expect(
        controller.dispatch(increment, () => Promise.reject(new Error('synthetic pre-commit failure'))),
    ).rejects.toThrow('synthetic pre-commit failure');
    expect(store.commit).toHaveBeenCalledOnce();
    expect(weight(controller)).toBe('71');
    expect(controller.getState()).toHaveProperty('error');
    expect(await controller.dispatch(increment)).toEqual({ result: 72, active: true });
});

it.each([false, true])('rereads an interrupted guarded commit before recovery (saved: %s)', async committed => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const commit = store.commit.getMockImplementation()!;
    const lostReceipt = new Error('synthetic commit failure');
    store.commit.mockImplementationOnce(async changes => {
        if (committed) await commit(changes);
        throw lostReceipt;
    });
    const recover = vi.fn(async (context: RecordContext) => {
        expect(context.snapshots[recordNamespace(scope)].revision).toBe(committed ? 1 : 0);
        expect(context.snapshots[recordNamespace(scope)].entries['hrt-weight']).toBe(committed ? '71' : undefined);
    });

    await expect(controller.dispatch(increment, async () => recover)).rejects.toBe(lostReceipt);
    expect(recover).toHaveBeenCalledOnce();
    expect(weight(controller)).toBe(committed ? '71' : undefined);
    expect(controller.getState()).toHaveProperty('error', lostReceipt);
    expect(await controller.dispatch(increment)).toEqual({ result: committed ? 72 : 71, active: true });
});

it('keeps a guarded commit recovery pending if its durable state cannot be read', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const lostReceipt = new Error('synthetic commit failure');
    store.commit.mockRejectedValueOnce(lostReceipt);
    store.read.mockRejectedValueOnce(new Error('synthetic read failure'));
    const recover = vi.fn(async () => {});

    await expect(controller.dispatch(increment, async () => recover)).rejects.toBe(lostReceipt);
    expect(recover).not.toHaveBeenCalled();
    expect(controller.getState()).toHaveProperty('error', lostReceipt);
    await expect(controller.dispatch(increment)).rejects.toThrow(/refresh/i);
    await controller.refresh();
    expect(recover).toHaveBeenCalledOnce();
    expect(await controller.dispatch(increment)).toEqual({ result: 71, active: true });
});

it('retries a failed recovery only after rereading its original record scope', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const commitError = new Error('synthetic commit failure');
    store.commit.mockRejectedValueOnce(commitError);
    const recover = vi.fn(async (context: RecordContext) => {
        expect(context.scope).toEqual(scope);
    });
    recover.mockRejectedValueOnce(new Error('synthetic release failure'));

    await expect(controller.dispatch(increment, async () => recover)).rejects.toThrow('synthetic commit failure');
    expect(recover).toHaveBeenCalledOnce();
    await expect(controller.dispatch(increment)).resolves.toEqual({ result: 71, active: true });
    expect(controller.getState()).toHaveProperty('error', commitError);
    await controller.activate({ ...scope, mode: 'transmasc' });
    expect(recover).toHaveBeenCalledOnce();
    expect(controller.getState()).not.toHaveProperty('error');
    await controller.activate(scope);
    expect(recover).toHaveBeenCalledTimes(2);
    expect(controller.getState()).not.toHaveProperty('error');
    await controller.refresh();
    expect(recover).toHaveBeenCalledTimes(2);
});

it('publishes a deferred recovery alongside the confirmed records from a later write', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    const commit = store.commit.getMockImplementation()!;
    const recoverEarlier = vi.fn(async () => true);
    recoverEarlier.mockRejectedValueOnce(new Error('synthetic release failure'));
    store.commit.mockRejectedValueOnce(new Error('synthetic commit failure'));
    await expect(controller.dispatch(increment, async () => recoverEarlier)).rejects.toThrow(
        'synthetic commit failure',
    );

    const lostReceipt = new Error('synthetic lost acknowledgement');
    store.commit.mockImplementationOnce(async changes => {
        await commit(changes);
        throw lostReceipt;
    });
    const recoverLater = vi.fn(async () => false);
    await expect(controller.dispatch(increment, async () => recoverLater)).rejects.toBe(lostReceipt);

    expect(recoverEarlier).toHaveBeenCalledTimes(2);
    expect(recoverLater).toHaveBeenCalledOnce();
    expect(weight(controller)).toBe('71');
    expect(controller.getState()).toHaveProperty('recoveryVersion', 1);
    await controller.dispatch(increment);
    expect(controller.getState()).toHaveProperty('recoveryVersion', 1);
});

it('rejects a failed commit without publishing it and keeps later edits usable', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    store.commit.mockRejectedValueOnce(new Error('synthetic disk full'));
    await expect(controller.dispatch(increment)).rejects.toThrow('synthetic disk full');
    expect(weight(controller)).toBeUndefined();
    expect(controller.getState()).toHaveProperty('error');
    expect(await controller.dispatch(increment)).toEqual({ result: 71, active: true });
    expect(controller.getState()).not.toHaveProperty('error');
});

it('requires refresh after a stale revision and never automatically replays an operation', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    store.data.set(recordNamespace(scope), { revision: 1, entries: { 'hrt-weight': '90' } });
    const operation = vi.fn(increment);
    await expect(controller.dispatch(operation)).rejects.toBeInstanceOf(StaleRevisionError);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(weight(controller)).toBeUndefined();
    await expect(controller.dispatch(operation)).rejects.toThrow(/refresh/i);
    await controller.refresh();
    expect(weight(controller)).toBe('90');
    expect(await controller.dispatch(operation)).toEqual({ result: 91, active: true });
});

it('guards an unchanged preferences dependency atomically with record mutations', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    store.data.set(PREFERENCES_NAMESPACE, { revision: 1, entries: { 'app-theme': 'dark' } });
    await expect(controller.dispatch(increment)).rejects.toBeInstanceOf(StaleRevisionError);
    expect(store.data.has(recordNamespace(scope))).toBe(false);
    expect(weight(controller)).toBeUndefined();
});

it('does not publish a stale hydration after the active account changes', async () => {
    const store = new TestStore();
    const gate = defer();
    const read = store.read.getMockImplementation()!;
    store.read.mockImplementationOnce(async namespace => {
        await gate.promise;
        return read(namespace);
    });
    const controller = new RecordController(store);
    const states: string[] = [];
    controller.subscribe(() => {
        const state = controller.getState();
        if (state.status === 'ready') states.push(state.scope.owner);
    });
    const first = controller.activate(scope);
    await vi.waitFor(() => expect(store.read).toHaveBeenCalled());
    const second = controller.activate({ ...scope, owner: '42' });
    gate.resolve();
    await Promise.all([first, second]);
    expect(states).toEqual(['42']);
});

it.each([
    { ...scope, owner: '42' },
    { ...scope, mode: 'transmasc' as const },
    { ...scope, backend: 'https://synthetic.invalid' },
])('finishes admitted writes in their captured scope while suppressing stale completion: %j', async nextScope => {
    const store = new TestStore();
    const controller = new RecordController(store);
    const mutable = { ...scope };
    await controller.activate(mutable);
    const gate = defer();
    const commit = store.commit.getMockImplementation()!;
    store.commit.mockImplementationOnce(async changes => {
        await gate.promise;
        return commit(changes);
    });
    const first = controller.dispatch(increment);
    const second = controller.dispatch(increment);
    await vi.waitFor(() => expect(store.commit).toHaveBeenCalledTimes(1));
    const switched = controller.activate(nextScope);
    mutable.owner = 'changed-by-caller';
    expect(controller.getState().status).toBe('loading');
    gate.resolve();
    expect(await first).toEqual({ result: 71, active: false });
    expect(await second).toEqual({ result: 72, active: false });
    await switched;
    expect(store.data.get(recordNamespace(scope))?.entries['hrt-weight']).toBe('72');
    expect(controller.getState()).toHaveProperty('scope', nextScope);
    expect(weight(controller)).toBe(recordNamespace(nextScope) === recordNamespace(scope) ? '72' : undefined);
});

it('rejects planner changes outside the captured read set before calling the store', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    for (const mutate of [
        (changes: StoreChange[]) => changes.pop(),
        (changes: StoreChange[]) => changes.push(changes[0]),
        (changes: StoreChange[]) => {
            changes[0] = { ...changes[0], namespace: recordNamespace({ ...scope, owner: '42' }) };
        },
        (changes: StoreChange[]) => {
            changes[0] = { ...changes[0], expectedRevision: 99 };
        },
        (changes: StoreChange[]) => {
            changes[0] = { ...changes[0], puts: { token: 'synthetic' } };
        },
    ]) {
        await expect(
            controller.dispatch(context => {
                const plan = increment(context);
                const changes = [...plan.changes];
                mutate(changes);
                return { ...plan, changes };
            }),
        ).rejects.toThrow();
    }
    expect(store.commit).not.toHaveBeenCalled();
});

it('isolates subscriber failures and prevents caller or adapter mutation of confirmed state', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    controller.subscribe(() => {
        throw new Error('synthetic listener');
    });
    const subscriber = vi.fn();
    const unsubscribe = controller.subscribe(subscriber);
    await controller.activate(scope);
    await controller.dispatch(increment);
    expect(weight(controller)).toBe('71');
    const state = controller.getState();
    if (state.status !== 'ready') throw new Error('not ready');
    expect(() => Object.assign(state.snapshots[recordNamespace(scope)].entries, { 'hrt-weight': '999' })).toThrow();
    expect(() => Object.assign(state.scope, { owner: '42' })).toThrow();
    expect(() => Object.assign(state, { status: 'idle' })).toThrow();
    Object.assign(store.data.get(recordNamespace(scope))!.entries, { 'hrt-weight': '999' });
    expect(weight(controller)).toBe('71');
    unsubscribe();
    const calls = subscriber.mock.calls.length;
    await controller.refresh();
    expect(subscriber).toHaveBeenCalledTimes(calls);
});

it('requires refresh after an invalid commit acknowledgement', async () => {
    const store = new TestStore();
    const controller = new RecordController(store);
    await controller.activate(scope);
    store.commit.mockResolvedValueOnce({});
    await expect(controller.dispatch(increment)).rejects.toThrow(/snapshot/i);
    expect(weight(controller)).toBeUndefined();
    await expect(controller.dispatch(increment)).rejects.toThrow(/refresh/i);
    await controller.refresh();
    await controller.dispatch(increment);
    expect(weight(controller)).toBe('71');
});

it('rejects a store snapshot containing credentials before publication', async () => {
    const store = new TestStore();
    store.data.set(namespacesFor(scope)[0], { revision: 0, entries: { token: 'synthetic' } });
    const controller = new RecordController(store);
    await expect(controller.activate(scope)).rejects.toThrow(/entry/);
    expect(controller.getState().status).toBe('error');
    expect(controller.getState()).not.toHaveProperty('snapshots');
});
