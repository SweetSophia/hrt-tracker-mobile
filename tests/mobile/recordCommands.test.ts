import { expect, it, vi } from 'vitest';
import { Route, Ester, ExtraKey } from '../../src/domain/engine';
import { patchRemovalPairs } from '../../src/domain/shared/patch';
import { RecordController } from '../../src/application/recordController';
import { WebRecordStore } from '../../src/platform/web/recordStore';
import {
    exportRecordState,
    planEdit,
    planPatchReplacement,
    planLegacyImport,
    prepareLegacyImport,
    readRecordState,
    reviewBinding,
    assertReview,
} from '../../src/records/commands';
import { planRecordOperation } from '../../src/records';
import { recordNamespace } from '../../src/records/scope';
import {
    planHistoricalBatch,
    planUndoHistoricalBatch,
    prepareHistoricalBatch,
    reviewHistoricalDoses,
} from '../../src/records/historicalCommands';
import type { HistoricalDosePeriod } from '../../src/utils/historicalDoses';
import { MAX_IMPORT_ENTRIES } from '../../src/utils/backupState';
import { TOMBSTONE_MAX_PER_KIND } from '../../src/utils/sync/types';

const scope = { backend: 'web', owner: 'local', mode: 'transfem' } as const;
const now = 1_800_000_000_000;
const event = { id: 'dose', route: Route.oral, ester: Ester.E2, extras: {}, timeH: now / 3600000, doseMG: 2 };
const historicalPeriod: HistoricalDosePeriod = {
    id: 'oral',
    dose: { route: Route.oral, ester: Ester.E2, doseMG: 1, extras: {} },
    startsOn: '2024-06-01',
    throughOn: '2024-06-02',
    everyDays: 1,
    clockTimes: ['08:00'],
};
const start = async () => {
    const data = new Map<string, string>();
    const store = new WebRecordStore(
        {
            getItem: k => data.get(k) ?? null,
            setItem: (k, v) => {
                data.set(k, v);
            },
            removeItem: k => {
                data.delete(k);
            },
        },
        'web',
    );
    const controller = new RecordController(store);
    await controller.activate(scope);
    const context = () => {
        const state = controller.getState();
        if (state.status !== 'ready') throw new Error('Not ready');
        return state;
    };
    return { controller, data, context, store };
};
it('serializes additions, deletion tombstones and explicit resurrection in one batch each', async () => {
    const { controller, data, context } = await start();
    await Promise.all([
        controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records: [event] }, now)),
        controller.dispatch(c =>
            planEdit(c, { kind: 'events', action: 'add', records: [{ ...event, id: 'second' }] }, now + 1),
        ),
    ]);
    expect(readRecordState(context()).events.map(e => e.id)).toEqual(['dose', 'second']);
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'delete', ids: ['dose'] }, now + 2));
    expect(JSON.parse(data.get('hrt-deletions')!).events.dose).toBe(now + 2);
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records: [event] }, now + 3));
    expect(JSON.parse(data.get('hrt-deletions')!).events.dose).toBeUndefined();
    expect(readRecordState(context()).events[1].updatedAt).toBe(now + 3);
});
it('stamps shared edits and explicit null removal without changing the other mode', async () => {
    const { controller, data, context } = await start();
    for (const [key, value] of [
        ['weight', 72],
        ['birth-year', 1990],
        ['age-beta', true],
        ['pk-params', null],
    ] as const)
        await controller.dispatch(c => planEdit(c, { kind: 'scalar', key, value }, now));
    expect(readRecordState(context())).toMatchObject({ weight: 72, birthYear: 1990, ageBeta: true, pkParams: null });
    expect(data.get('hrt-weight-at')).toBe(String(now));
    expect(data.get('hrt-pk-params-at')).toBe(String(now));
    expect(data.get('hrt-model-settings-at')).toBe(String(now));
    expect(data.has('hrt-pk-params')).toBe(false);
    expect(data.has('hrt-masc-events')).toBe(false);
});
it('plans legacy imports deterministically with assigned IDs and dates and commits active arrays', async () => {
    const { controller, context } = await start();
    let id = 0;
    const prepared = prepareLegacyImport(
        { events: [{ ...event, id: undefined }], weight: 73 },
        now,
        () => `id-${++id}`,
    );
    const a = planLegacyImport(context(), prepared, 'replace', now);
    expect(planLegacyImport(context(), prepared, 'replace', now)).toEqual(a);
    expect(id).toBe(1);
    await controller.dispatch(c => planLegacyImport(c, prepared, 'replace', now));
    expect(readRecordState(context()).events).toHaveLength(1);
    expect(readRecordState(context()).events[0].id).toBe('id-1');
    expect(readRecordState(context()).weight).toBe(73);
});
it('rejects a reviewed operation after a queued edit, without applying or replaying it', async () => {
    const { controller, context } = await start();
    const binding = reviewBinding(context());
    const edit = controller.dispatch(c => planEdit(c, { kind: 'scalar', key: 'weight', value: 72 }, now));
    const restore = controller.dispatch(c => {
        assertReview(c, binding);
        return planRecordOperation(c, s => s.setItem('hrt-weight', '50'));
    });
    await edit;
    await expect(restore).rejects.toThrow('review');
    expect(readRecordState(context()).weight).toBe(72);
    expect(context().snapshots[recordNamespace(scope)].revision).toBe(1);
});

it('saves a reconstructed batch once when its original operation is replayed', async () => {
    const { controller, context } = await start();
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    const save = () => controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    await save();
    await save();
    const saved = readRecordState(context()).events;
    expect(saved).toHaveLength(2);
    expect(saved.map(dose => dose.reconstructedBatchId)).toEqual([batch.id, batch.id]);
    expect(saved.every(dose => dose.updatedAt === now + 1)).toBe(true);
    expect(context().snapshots[recordNamespace(scope)].revision).toBe(1);
});

it('rereads an uncertain historical save in the active scope before retrying', async () => {
    const { controller, context, store } = await start();
    const activeScope = context().scope;
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    const commit = store.commit.bind(store);
    vi.spyOn(store, 'commit').mockImplementationOnce(async changes => {
        await commit(changes);
        throw new Error('Acknowledgement lost');
    });
    const save = () => controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    await expect(save()).rejects.toThrow('Acknowledgement lost');
    expect(readRecordState(context()).events).toEqual([]);
    await controller.rereadActive();
    expect(context().scope).toBe(activeScope);
    expect(readRecordState(context()).events).toHaveLength(2);
    await save();
    expect(readRecordState(context()).events).toHaveLength(2);
});

it('keeps a historical review valid when a browser reread reorders snapshot keys', async () => {
    const { controller, context } = await start();
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records: [event] }, now));
    await controller.dispatch(c => planEdit(c, { kind: 'scalar', key: 'weight', value: 72 }, now + 1));
    const before = context().snapshots[recordNamespace(scope)];
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now + 1);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 2);

    await controller.rereadActive();
    const after = context().snapshots[recordNamespace(scope)];
    expect(after).toEqual(before);
    expect(Object.keys(after.entries)).not.toEqual(Object.keys(before.entries));

    await controller.dispatch(c => planHistoricalBatch(c, batch, now + 2));
    expect(readRecordState(context()).events.map(dose => dose.id)).toEqual([
        event.id,
        ...batch.records.map(dose => dose.id),
    ]);
});

it('requires a new historical preview when the log changed before saving', async () => {
    const { controller, context } = await start();
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records: [event] }, now));
    await expect(controller.dispatch(c => planHistoricalBatch(c, batch, now + 1))).rejects.toThrow('review');
    expect(readRecordState(context()).events.map(dose => dose.id)).toEqual([event.id]);
    expect(context().error).toBeUndefined();
});

it('cannot save a reviewed historical batch after switching modes', async () => {
    const { controller, context } = await start();
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    await controller.activate({ ...scope, mode: 'transmasc' });

    await expect(controller.dispatch(c => planHistoricalBatch(c, batch, now + 1))).rejects.toThrow('review');
    expect(readRecordState(context()).events).toEqual([]);
    await controller.activate(scope);
    expect(readRecordState(context()).events).toEqual([]);
});

it('keeps an edited reconstructed record when batch Undo is requested', async () => {
    const { controller, context } = await start();
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    await controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    const [saved] = readRecordState(context()).events;
    await controller.dispatch(c =>
        planEdit(c, { kind: 'events', action: 'update', records: [{ ...saved, doseMG: 1.5 }] }, now + 2),
    );
    await expect(controller.dispatch(c => planUndoHistoricalBatch(c, batch, now + 3))).rejects.toThrow('changed');
    expect(readRecordState(context()).events.map(dose => dose.doseMG)).toEqual([1.5, 1]);
    expect(context().error).toBeUndefined();
});

it('declines historical batch Undo when the stored log has a duplicate record ID', async () => {
    const { controller, context } = await start();
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    const otherDose = { ...event, id: batch.records[0].id, doseMG: 5 };
    await controller.dispatch(c =>
        planRecordOperation(c, s => s.setItem('hrt-events', JSON.stringify([otherDose, ...batch.records]))),
    );
    expect(readRecordState(context()).events).toHaveLength(3);

    await expect(controller.dispatch(c => planUndoHistoricalBatch(c, batch, now + 3))).rejects.toThrow('changed');
    expect(readRecordState(context()).events).toHaveLength(3);
});

it('pairs a reviewed removal to its particular patch and undoes both together', async () => {
    const { controller, context } = await start();
    const patch: HistoricalDosePeriod = {
        ...historicalPeriod,
        id: 'patch',
        dose: {
            route: Route.patchApply,
            ester: Ester.E2,
            doseMG: 0,
            extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 24 },
        },
    };
    const review = reviewHistoricalDoses(
        context(),
        [patch],
        { removals: new Map([['patch:2024-06-01T08:00', new Date('2024-06-02T08:00:00').getTime()]]) },
        now,
    );
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    await controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    const [first, removal, replacement] = readRecordState(context()).events;
    expect(removal).toMatchObject({
        route: Route.patchRemove,
        timeH: replacement.timeH,
        patchApplicationId: first.id,
        reconstructedBatchId: batch.id,
    });
    await controller.dispatch(c => planUndoHistoricalBatch(c, batch, now + 2));
    expect(readRecordState(context()).events).toEqual([]);
});

it('requires a wear duration or a known removal for every approved historical patch', async () => {
    const { context } = await start();
    const period: HistoricalDosePeriod = {
        ...historicalPeriod,
        id: 'patch',
        dose: { route: Route.patchApply, ester: Ester.E2, doseMG: 0, extras: { [ExtraKey.releaseRateUGPerDay]: 50 } },
    };
    const removals = new Map([['patch:2024-06-01T08:00', new Date('2024-06-02T08:00:00').getTime()]]);
    let next = 0;
    const batch = () =>
        prepareHistoricalBatch(
            reviewHistoricalDoses(context(), [period], { removals }, now),
            () => `id-${++next}`,
            now,
        );
    expect(batch).toThrow('wear duration or removal time');
    removals.set('patch:2024-06-02T08:00', new Date('2024-06-03T08:00:00').getTime());
    expect(batch().records.map(event => event.route)).toEqual([
        Route.patchApply,
        Route.patchRemove,
        Route.patchApply,
        Route.patchRemove,
    ]);
});

it.each([
    { case: 'restore the original match', existed: true, replaced: false },
    { case: 'keep a later removal', existed: false, replaced: false },
    { case: 'refuse a different patch with identical contents', existed: true, replaced: true },
])('checks inferred patch links on Undo to $case', async ({ existed, replaced }) => {
    const { controller, context } = await start();
    const patch = {
        route: Route.patchApply,
        ester: Ester.E2,
        doseMG: 0,
        extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 72 },
    };
    const manualApply = {
        ...patch,
        id: 'manual-apply',
        timeH: new Date('2024-06-03T08:00:00').getTime() / 3600000,
    };
    const manualRemoval = {
        ...event,
        route: Route.patchRemove,
        doseMG: 0,
        id: 'manual-removal',
        timeH: new Date('2024-06-04T08:00:00').getTime() / 3600000,
    };
    const unpairedRemoval = {
        ...manualRemoval,
        id: 'unpaired-removal',
        timeH: new Date('2024-06-02T08:00:00').getTime() / 3600000,
    };
    const add = (records: (typeof manualApply | typeof manualRemoval)[]) =>
        controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records }, now));
    await add(existed ? [manualApply, unpairedRemoval, manualRemoval] : [manualApply]);
    const period = { ...historicalPeriod, id: 'past-patch', throughOn: '2024-06-01', dose: patch };
    const review = reviewHistoricalDoses(context(), [period], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    await controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    // At save, the new patch closes at the formerly unmatched removal without shifting
    // any existing pair. Later deleting that removal changes the inferred links.
    if (existed)
        await controller.dispatch(c =>
            planEdit(c, { kind: 'events', action: 'delete', ids: [unpairedRemoval.id] }, now + 2),
        );
    else await add([manualRemoval]);
    if (replaced) {
        await controller.dispatch(c => {
            const events = readRecordState(c).events.map(dose =>
                dose.id === manualApply.id ? { ...dose, id: 'replacement-apply' } : dose,
            );
            return planRecordOperation(c, s => s.setItem('hrt-events', JSON.stringify(events)));
        });
    }
    const reportedTarget = () => {
        const events = readRecordState(context()).events;
        return patchRemovalPairs(events).get(events.find(dose => dose.id === manualRemoval.id)!)?.id;
    };
    expect(reportedTarget()).toBe(batch.records[0].id);

    const undo = controller.dispatch(c => planUndoHistoricalBatch(c, batch, now + 3));
    if (existed && !replaced) {
        await undo;
        expect(reportedTarget()).toBe(manualApply.id);
    } else {
        await expect(undo).rejects.toThrow('changed');
        expect(reportedTarget()).toBe(batch.records[0].id);
    }
});

it('keeps a later removal from shifting to a different patch when an earlier match is restored', async () => {
    const { controller, context } = await start();
    const patch = {
        route: Route.patchApply,
        ester: Ester.E2,
        doseMG: 0,
        extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 120 },
    };
    const at = (day: number) => new Date(`2024-06-0${day}T08:00:00`).getTime() / 3600000;
    const application = (day: number) => ({ ...patch, id: `apply-${day}`, timeH: at(day) });
    const removal = (day: number) => ({
        ...event,
        id: `remove-${day}`,
        route: Route.patchRemove,
        doseMG: 0,
        timeH: at(day),
    });
    await controller.dispatch(c =>
        planEdit(
            c,
            { kind: 'events', action: 'add', records: [application(3), application(4), removal(2), removal(5)] },
            now,
        ),
    );
    const period = { ...historicalPeriod, id: 'cascade', throughOn: '2024-06-01', dose: patch };
    let next = 0;
    const batch = prepareHistoricalBatch(
        reviewHistoricalDoses(context(), [period], {}, now),
        () => `id-${++next}`,
        now + 1,
    );
    await controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'delete', ids: ['remove-2'] }, now + 2));
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records: [removal(6)] }, now + 3));
    const targets = () =>
        [...patchRemovalPairs(readRecordState(context()).events)].map(([remove, apply]) => [remove.id, apply.id]);
    const before = [
        ['remove-5', batch.records[0].id],
        ['remove-6', 'apply-3'],
    ];
    expect(targets()).toEqual(before);
    await expect(controller.dispatch(c => planUndoHistoricalBatch(c, batch, now + 4))).rejects.toThrow('changed');
    expect(targets()).toEqual(before);
});

it('declines a backfill that would make the dose history too large to back up', async () => {
    const { controller, context } = await start();
    const events = Array.from({ length: MAX_IMPORT_ENTRIES }, (_, index) => ({ ...event, id: `existing-${index}` }));
    await controller.dispatch(c => planRecordOperation(c, s => s.setItem('hrt-events', JSON.stringify(events))));
    expect(reviewHistoricalDoses(context(), [historicalPeriod], {}, now).preview).toEqual({
        ok: false,
        reason: 'history_limit',
    });
});

it('protects recent unrelated deletions when a later Undo would exceed the tombstone limit', async () => {
    const { controller, context, data } = await start();
    const review = reviewHistoricalDoses(context(), [historicalPeriod], {}, now);
    let next = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++next}`, now + 1);
    await controller.dispatch(c => planHistoricalBatch(c, batch, now + 1));
    const deletions = Object.fromEntries(
        Array.from({ length: TOMBSTONE_MAX_PER_KIND - 1 }, (_, index) => [`deleted-${index}`, now + 2]),
    );
    await controller.dispatch(c =>
        planRecordOperation(c, s => s.setItem('hrt-deletions', JSON.stringify({ events: deletions }))),
    );

    const otherPeriod = { ...historicalPeriod, startsOn: '2024-06-05', throughOn: '2024-06-06' };
    expect(reviewHistoricalDoses(context(), [otherPeriod], {}, now + 3).preview).toEqual({
        ok: false,
        reason: 'undo_limit',
    });
    await expect(controller.dispatch(c => planUndoHistoricalBatch(c, batch, now + 3))).rejects.toThrow('changed');
    expect(readRecordState(context()).events).toHaveLength(2);
    expect(JSON.parse(data.get('hrt-deletions')!).events).toEqual(deletions);
});

it('assigns legacy template timestamps once and preserves both-mode import payloads', () => {
    const raw = {
        modes: { transfem: { doseTemplates: [{ id: 'old' }] }, transmasc: { events: [{ id: 'kept' }, {}] } },
    };
    const prepared = prepareLegacyImport(raw, now, () => 'generated') as typeof raw;
    expect(prepared.modes.transfem.doseTemplates[0]).toEqual({ id: 'old', createdAt: now });
    expect(prepared.modes.transmasc.events).toEqual([{ id: 'kept' }, { id: 'generated' }]);
    expect(raw.modes.transfem.doseTemplates[0]).toEqual({ id: 'old' });
});
it('imports both modes and keeps inactive records while merging into the active mode', async () => {
    const { controller, data, context } = await start();
    const input = prepareLegacyImport(
        {
            modes: {
                transfem: { events: [event] },
                transmasc: { events: [{ ...event, id: 't', route: Route.injection, ester: Ester.TE }] },
            },
        },
        now,
        () => 'generated',
    );
    await controller.dispatch(c => planLegacyImport(c, input, 'replace', now));
    expect(readRecordState(context()).events.map(e => e.id)).toEqual(['dose']);
    expect(JSON.parse(data.get('hrt-masc-events')!).map((e: { id: string }) => e.id)).toEqual(['t']);
    const merge = prepareLegacyImport({ events: [{ ...event, id: 'new' }] }, now, () => 'generated');
    await controller.dispatch(c => planLegacyImport(c, merge, 'merge', now));
    expect(readRecordState(context()).events.map(e => e.id)).toEqual(['dose', 'new']);
    expect(JSON.parse(data.get('hrt-masc-events')!).map((e: { id: string }) => e.id)).toEqual(['t']);
});
it('stamps an explicitly emptied plan and removes only the active legacy CPA key', async () => {
    const { controller, data } = await start();
    await controller.dispatch(c => planEdit(c, { kind: 'plan', action: 'clear' }, now));
    expect(data.get('hrt-plan')).toBe('[]');
    expect(data.get('hrt-plan-at')).toBe(String(now));
    expect(data.has('hrt-masc-plan')).toBe(false);
});

it('exports empty and account snapshots without reading the retired global age flag', async () => {
    const { controller, context } = await start();
    for (const owner of ['local', 'synthetic-account']) {
        await controller.activate({ ...scope, owner });
        expect(exportRecordState(context())).toMatchObject({ events: [], weight: 70 });
    }
});

it('commits each patch change as one operation and returns exactly the records to undo', async () => {
    const { controller, context } = await start();
    const patch = { ...event, route: Route.patchApply, doseMG: 0, extras: { releaseRateUGPerDay: 100 } };
    const next = { ...patch, id: 'next-patch', timeH: patch.timeH + 72 };
    const [first, replacement] = await Promise.all([
        controller.dispatch(c => planPatchReplacement(c, [patch], ['unused'], now)),
        controller.dispatch(c => planPatchReplacement(c, [next], ['removed-first'], now + 1)),
    ]);
    expect(first.result).toEqual([patch.id]);
    expect(replacement.result).toEqual(['removed-first', next.id]);
    expect(context().snapshots[recordNamespace(scope)].revision).toBe(2);
    expect(readRecordState(context()).events).toMatchObject([
        { id: patch.id, updatedAt: now },
        { id: 'removed-first', route: Route.patchRemove, timeH: next.timeH, updatedAt: now + 1 },
        { id: next.id, route: Route.patchApply, timeH: next.timeH, updatedAt: now + 1 },
    ]);

    const replay = await controller.dispatch(c => planPatchReplacement(c, [next], ['removed-first'], now + 2));
    expect(replay.result).toEqual([]);
    expect(readRecordState(context()).events).toHaveLength(3);
    await controller.dispatch(c => planEdit(c, { kind: 'events', action: 'delete', ids: replacement.result }, now + 3));
    expect(readRecordState(context()).events.map(e => e.id)).toEqual([patch.id]);
});
