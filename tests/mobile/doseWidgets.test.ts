import { describe, expect, it } from 'vitest';
import { Ester, Route, type DoseEvent, type HRTMode } from '../../src/domain/types';
import { planEdit, planLegacyImport, readRecordState } from '../../src/records/commands';
import { planWidgetMutation } from '../../src/records/widgetCommands';
import { PREFERENCES_NAMESPACE, recordNamespace } from '../../src/records/scope';
import type { RecordContext, RecordPlan } from '../../src/records/snapshot';
import { reminderDay, scheduleDoseReminders } from '../../src/utils/doseReminders';
import { draftToItem, freshDraft, planEvent, type PlanItem } from '../../src/utils/plan';
import { followingPlanDay, localPlanDay, planAgenda } from '../../src/utils/planOccurrences';
import { quickLogProgress, quickLogProjection, quickLogSlot } from '../../src/utils/quickDoseWidget';
import { widgetItems, widgetKey, type WidgetMutation } from '../../src/utils/doseWidgets';

const day = '2026-03-05';
const at = (time: string) => new Date(day + 'T' + time).getTime();
const morning = day + 'T08:00';
const evening = day + 'T20:00';
const pill = draftToItem(
    { ...freshDraft(Route.oral, Ester.E2), freq: 'd2', clockTimes: ['08:00', '20:00'] },
    'plan-1',
    undefined,
    at('00:00'),
)!;
const eventId = 'c4e3bfec-abcf-41fe-be82-ea90baa49b1e';
const key = widgetKey('transfem', pill);

function context(item = pill, events: DoseEvent[] = [], mode: HRTMode = 'transfem'): RecordContext {
    const scope = { backend: 'offline', owner: 'local', mode };
    return {
        scope,
        snapshots: {
            [recordNamespace(scope)]: {
                revision: 1,
                entries: { 'hrt-plan': JSON.stringify([item]), 'hrt-events': JSON.stringify(events) },
            },
            [PREFERENCES_NAMESPACE]: { revision: 1, entries: {} },
        },
    };
}

function applyChanges<T>(before: RecordContext, { changes, result }: RecordPlan<T>) {
    const snapshots = { ...before.snapshots };
    for (const change of changes) {
        const entries = { ...snapshots[change.namespace].entries, ...change.puts };
        for (const removed of change.removes) delete entries[removed];
        snapshots[change.namespace] = { revision: snapshots[change.namespace].revision + 1, entries };
    }
    const after = { ...before, snapshots };
    return { result, after, data: readRecordState(after) };
}

function apply(before: RecordContext, mutation: WidgetMutation, now = at('20:05'), newId = eventId) {
    return applyChanges(before, planWidgetMutation(before, mutation, newId, now));
}

function quickLog(before: RecordContext, item: PlanItem, now: number): WidgetMutation {
    const revision = before.snapshots[recordNamespace(before.scope)].revision;
    return { key: widgetKey(before.scope.mode, item), slot: quickLogSlot(now, revision), kind: 'log' };
}

describe('untimed Quick Log widgets', () => {
    it('projects both prior doses when a half-day log is slightly early', () => {
        const time = (local: string) => new Date(local).getTime();
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'e1.5' }, 'rotation')!;
        const events = [
            planEvent(item, 'one', time('2026-03-28T08:00:20')),
            planEvent(item, 'two', time('2026-03-29T08:00')),
        ];
        const now = time('2026-03-30T08:00');
        const nextAt = time('2026-03-31T00:00');
        expect(quickLogProgress(item, events, now)).toEqual({ state: 'rest', nextAt });
        expect(quickLogProjection(item, events, now, 7)).toMatchObject({
            version: 3,
            revision: 7,
            states: [
                { at: time('2026-03-30T00:00'), state: 'rest' },
                { at: nextAt, state: 'ready' },
            ],
        });
        const reconstructed = {
            ...planEvent(item, 'reconstructed', time('2026-03-28T15:00')),
            reconstructedBatchId: 'batch',
        };
        expect(quickLogProjection(item, [...events, reconstructed], now, 7)).toEqual(
            quickLogProjection(item, events, now, 7),
        );
    });

    it('offers an untimed plan, logs the actual time once and undoes only its unchanged record', () => {
        const now = at('19:00');
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd1' }, 'untimed', undefined, now)!;
        const before = context(item);
        const [tile] = widgetItems('transfem', [item], [], now, () => 'Example', 1);
        expect(tile).toMatchObject({
            key: widgetKey('transfem', item),
            times: [],
            quickLog: { version: 3, revision: 1, states: [{ at: at('00:00'), state: 'ready' }] },
        });

        const tap = quickLog(before, item, now);
        expect(tap.slot).toBe('quick:20517:1');
        const saved = apply(before, tap, now);
        expect(saved.result).toBe('saved');
        expect(saved.data.events).toEqual([expect.objectContaining({ id: eventId, timeH: now / 3600000 })]);
        expect(saved.data.plan[0].outcomes).toBeUndefined();
        expect(apply(saved.after, tap, now + 1).result).toBe('stale');
        expect(apply(saved.after, quickLog(saved.after, item, now), now + 1).result).toBe('stale');

        const undo = { ...quickLog(saved.after, item, now), kind: 'undo' as const, eventId };
        const edited = { ...saved.data.events[0], updatedAt: now + 1 };
        expect(apply(context(saved.data.plan[0], [edited]), { ...undo, slot: tap.slot }, now + 2).result).toBe('stale');
        const undone = apply(saved.after, undo, now + 2);
        expect(undone).toMatchObject({ result: 'saved', data: { events: [], plan: [item] } });
        expect(undone.data.plan[0].quickWidgetUndo).toBeUndefined();
        expect(apply(undone.after, tap, now + 3).result).toBe('stale');
    });

    it('expires the prior local day’s Undo even when a fresh action carries the current revision', () => {
        const now = at('23:50');
        const next = new Date(followingPlanDay(day) + 'T00:10:00').getTime();
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd1' }, 'untimed', undefined, now)!;
        const before = context(item);
        const saved = apply(before, quickLog(before, item, now), now);
        expect(saved.result).toBe('saved');
        const project = (time: number) =>
            widgetItems('transfem', saved.data.plan, saved.data.events, time, () => 'Pill', 2);
        expect(project(now)[0].quickLog?.undo?.eventId).toBe(eventId);
        expect(project(next)[0].quickLog?.undo).toBeUndefined();
        const rejected = apply(saved.after, { ...quickLog(saved.after, item, next), kind: 'undo', eventId }, next);
        expect(rejected).toMatchObject({ result: 'stale', data: { events: saved.data.events } });
    });

    it.each(['Quick Log', 'scheduled'] as const)(
        'refuses a fresh %s Undo after a records-only replacement changes the amount at the same stamp',
        kind => {
            const now = at('08:01');
            const item =
                kind === 'scheduled'
                    ? pill
                    : draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd1' }, 'untimed', undefined, now)!;
            const before = context(item);
            const log: WidgetMutation =
                kind === 'scheduled' ? { key, slot: morning, kind: 'log' } : quickLog(before, item, now);
            const saved = apply(before, log, now);
            expect(saved.result).toBe('saved');
            const changed = { ...saved.data.events[0], doseMG: saved.data.events[0].doseMG + 1 };
            const importedAt = at('10:01');
            const imported = applyChanges(saved.after, planLegacyImport(saved.after, [changed], 'replace', importedAt));
            expect(imported.data.events).toEqual([changed]);

            const currentLog = kind === 'scheduled' ? log : quickLog(imported.after, item, importedAt);
            const rejected = apply(imported.after, { ...currentLog, kind: 'undo', eventId }, importedAt);
            expect(rejected).toMatchObject({ result: 'stale', data: { events: [changed] } });

            const currentItem = imported.data.plan[0];
            const [widget] = widgetItems(
                'transfem',
                [currentItem],
                imported.data.events,
                importedAt,
                () => 'Example',
                3,
            );
            if (kind === 'scheduled') {
                expect(widget.rows.find(row => row.slot === morning)?.undoable).toBe(false);
            } else {
                expect(widget.quickLog?.undo).toBeUndefined();
            }
        },
    );

    it('allows the next deliberate dose but rejects a stale tap and respects existing History records', () => {
        const now = at('19:00');
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd2' }, 'untimed', undefined, now)!;
        const before = context(item);
        const firstTap = quickLog(before, item, at('08:00'));
        const first = apply(before, firstTap, at('08:00'));
        expect(first.result).toBe('saved');
        expect(apply(first.after, firstTap, now).result).toBe('stale');
        const saved = apply(first.after, quickLog(first.after, item, now), now, 'second');
        expect(saved.result).toBe('saved');
        expect(saved.data.events).toHaveLength(2);
        expect(apply(saved.after, quickLog(saved.after, item, now), now + 1).result).toBe('stale');
        const replacement = { ...quickLog(saved.after, item, now), kind: 'undo' as const, eventId: 'second' };
        expect(apply(saved.after, replacement, now + 1).data.events).toEqual(first.data.events);
        const tomorrow = new Date(followingPlanDay(day) + 'T08:00:00').getTime();
        expect(apply(saved.after, quickLog(saved.after, item, tomorrow), tomorrow, 'tomorrow').result).toBe('saved');
    });

    it('counts doses already entered in History, including a future record for the same day', () => {
        const now = at('19:00');
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd1' }, 'untimed', undefined, now)!;
        const future = planEvent(item, 'future', at('21:00'));
        const before = context(item, [future]);
        const states = widgetItems('transfem', [item], [future], now, () => 'Example', 1)[0].quickLog?.states;
        expect(states).toEqual([
            { at: at('00:00'), state: 'reserved' },
            { at: at('21:00'), state: 'taken' },
            { at: new Date(followingPlanDay(day) + 'T00:00:00').getTime(), state: 'ready' },
        ]);
        for (const time of [now, at('21:00')]) {
            const rejected = apply(before, quickLog(before, item, time), time);
            expect(rejected.result).toBe('stale');
            expect(rejected.data.events).toEqual([future]);
        }
    });

    it('reserves the next day’s quota for an already-entered future dose', () => {
        const now = at('19:00');
        const tomorrow = followingPlanDay(day);
        const nextDay = new Date(tomorrow + 'T00:00:00').getTime();
        const recordedAt = new Date(tomorrow + 'T08:00:00').getTime();
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd1' }, 'untimed', undefined, now)!;
        const future = planEvent(item, 'future', recordedAt);
        const [tile] = widgetItems('transfem', [item], [future], now, () => 'Pill', 1);
        expect(tile.quickLog?.states).toEqual([
            { at: at('00:00'), state: 'ready' },
            { at: nextDay, state: 'reserved' },
            { at: recordedAt, state: 'taken' },
            { at: new Date(followingPlanDay(tomorrow) + 'T00:00:00').getTime(), state: 'ready' },
        ]);
        const before = context(item, [future]);
        const saved = apply(before, quickLog(before, item, now), now);
        expect(saved.result).toBe('saved');
        const rejected = apply(saved.after, quickLog(saved.after, item, nextDay), nextDay, 'duplicate');
        expect(rejected).toMatchObject({ result: 'stale', data: { events: saved.data.events } });
    });

    it.each(['08:00', '21:00'])('keeps Quick Log ready for a reconstructed record at %s', time => {
        const now = at('19:00');
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'd1' }, 'untimed', undefined, now)!;
        const reconstructed = {
            ...planEvent(item, 'reconstructed', at(time)),
            reconstructedBatchId: 'batch',
        };
        const before = context(item, [reconstructed]);

        expect(quickLogProgress(item, [reconstructed], now)).toEqual({ state: 'ready' });
        expect(quickLogProjection(item, [reconstructed], now, 1)).toEqual(quickLogProjection(item, [], now, 1));
        const saved = apply(before, quickLog(before, item, now), now);
        expect(saved.result).toBe('saved');
        expect(saved.data.events).toContainEqual(reconstructed);
        expect(saved.data.events).toHaveLength(2);
    });

    it('refuses interval rest days and releases the tile when the next dose day begins', () => {
        const now = at('19:00');
        const due = new Date('2026-03-07T00:00:00').getTime();
        const item = draftToItem({ ...freshDraft(Route.oral, Ester.E2), freq: 'e3' }, 'interval', undefined, now)!;
        const previous = planEvent(item, 'from-history', new Date('2026-03-04T22:00:00').getTime());
        const before = context(item, [previous]);
        expect(widgetItems('transfem', [item], [previous], now, () => 'Example', 1)[0].quickLog?.states).toEqual([
            { at: at('00:00'), state: 'rest' },
            { at: due, state: 'ready' },
        ]);
        expect(apply(before, quickLog(before, item, now), now).result).toBe('stale');
        expect(apply(before, quickLog(before, item, due), due).result).toBe('saved');
    });

    it('undoes a patch replacement as a pair and cannot log a plan with active clock times', () => {
        const now = at('19:00');
        const item = draftToItem(
            { ...freshDraft(Route.patchApply, Ester.E2), freq: 'd1', replacePreviousPatch: true },
            'untimed-patch',
            undefined,
            now,
        )!;
        const previous = planEvent(item, 'old-patch', at('00:00') - 25 * 3600000);
        const before = context(item, [previous]);
        const saved = apply(before, quickLog(before, item, now), now);
        expect(saved.data.events.map(e => e.route)).toEqual([Route.patchApply, Route.patchRemove, Route.patchApply]);
        const [old, removal, applied] = saved.data.events;
        for (const record of [applied, removal]) {
            const events = saved.data.events.map(e => (e === record ? { ...e, reconstructedBatchId: 'batch' } : e));
            const reconstructed = context(saved.data.plan[0], events);
            const rejected = apply(
                reconstructed,
                { ...quickLog(reconstructed, item, now), kind: 'undo', eventId },
                now + 1,
            );
            expect(rejected).toMatchObject({ result: 'stale', data: { events } });
        }
        const reassigned = { ...removal, patchApplicationId: 'another-patch' };
        const sameStamp = context(saved.data.plan[0], [old, reassigned, applied]);
        const wrongPair = apply(sameStamp, { ...quickLog(sameStamp, item, now), kind: 'undo', eventId }, now + 1);
        expect(wrongPair).toMatchObject({ result: 'stale', data: { events: [old, reassigned, applied] } });
        const laterRemoval = {
            ...removal,
            id: 'later-removal',
            patchApplicationId: applied.id,
            timeH: applied.timeH + 1,
        };
        const removedPatch = context(saved.data.plan[0], [...saved.data.events, laterRemoval]);
        const wouldDangle = apply(
            removedPatch,
            { ...quickLog(removedPatch, item, now), kind: 'undo', eventId },
            now + 1,
        );
        expect(wouldDangle).toMatchObject({ result: 'stale', data: { events: [...saved.data.events, laterRemoval] } });
        const undone = apply(saved.after, { ...quickLog(saved.after, item, now), kind: 'undo', eventId }, now + 1);
        expect(undone.data.events).toEqual([previous]);
        const timed = context();
        expect(apply(timed, quickLog(timed, pill, now), now).result).toBe('stale');
    });
});

describe('scheduled dose widgets', () => {
    it('keeps reconstructed records out of timed tiles and their travel and reservation metadata', () => {
        const now = at('12:00');
        const events = [
            planEvent(pill, 'reconstructed-morning', at('08:00')),
            planEvent(pill, 'future', at('20:00')),
        ].map(event => ({ ...event, reconstructedBatchId: 'batch' }));
        const project = (records: DoseEvent[]) => widgetItems('transfem', [pill], records, now, () => 'Pill', 1);
        expect(project(events)).toEqual(project([]));
        const saved = apply(context(pill, events), { key, slot: morning, kind: 'log' }, now);
        expect(saved.result).toBe('saved');
        expect(saved.data.events).toEqual(expect.arrayContaining(events));
        expect(saved.data.events).toHaveLength(3);
    });

    it('keeps a legacy scheduled log linked and editable without trusting a timestamp-only Undo receipt', () => {
        const now = at('08:01');
        const item = {
            ...pill,
            outcomes: [{ slot: morning, eventId, widgetUndo: { savedAt: now, pairedRemoval: false } }],
        };
        const event = { ...planEvent(item, eventId, now), updatedAt: now };
        const [widget] = widgetItems('transfem', [item], [event], now, () => 'Pill', 1);
        expect(widget.rows.find(row => row.slot === morning)).toMatchObject({
            linked: true,
            state: 'logged',
            eventId,
            undoable: false,
        });
        const undo = apply(context(item, [event]), { key, slot: morning, kind: 'undo', eventId }, now + 1);
        expect(undo).toMatchObject({ result: 'stale', data: { events: [event] } });
    });

    it('lists recent History times and marks a row linked only when its assigned event matches the slot outcome', () => {
        const recorded = at('08:01');
        const saved = apply(context(), { key, slot: morning, kind: 'log' }, recorded);
        expect(saved.result).toBe('saved');
        const project = (item: PlanItem, events: DoseEvent[]) =>
            widgetItems('transfem', [item], events, recorded, () => 'Example', 1)[0];
        const item = saved.data.plan[0];
        expect(project(item, saved.data.events).rows[0]).toMatchObject({ slot: morning, eventId, linked: true });

        // Move the linked dose to another day in History and enter a different dose on the original morning.
        const movedAt = new Date('2026-03-04T08:01:00').getTime();
        const moved = { ...saved.data.events[0], timeH: movedAt / 3600000 };
        const edited = applyChanges(
            saved.after,
            planEdit(saved.after, { kind: 'events', action: 'update', records: [moved] }, recorded + 1),
        );
        const manual = planEvent(pill, '3008f6e1-dc46-4117-b209-8bd65a625363', recorded);
        const { data } = applyChanges(
            edited.after,
            planEdit(edited.after, { kind: 'events', action: 'add', records: [manual] }, recorded + 2),
        );
        const widget = project(data.plan[0], data.events);
        expect(data.plan[0].outcomes?.[0]).toMatchObject({ slot: morning, eventId: moved.id });
        expect(widget.historyAt).toEqual([movedAt, recorded]);
        expect(widget.rows[0]).toMatchObject({ slot: morning, state: 'logged', eventId: manual.id });
        expect(widget.rows[0]).not.toHaveProperty('linked');
        expect(project(pill, [manual]).rows[0]).not.toHaveProperty('linked');
    });

    it('retains the previous schedule when the destination is two dates earlier and keeps its retired time out of the picker', () => {
        const original = process.env.TZ;
        try {
            process.env.TZ = 'Pacific/Kiritimati';
            const now = Date.parse('2026-03-05T10:30:00Z'); // March 6 00:30 at UTC+14.
            const skip = '2026-03-04T20:00';
            const revision = { ...pill.schedule![0], effectiveOn: '2026-03-01', firstDay: '2026-03-01' };
            const item = {
                ...pill,
                timesPerDay: 1,
                outcomes: [{ slot: skip, eventId: null }],
                schedule: [
                    revision,
                    { ...revision, effectiveOn: day, firstDay: day, timesPerDay: 1, clockTimes: ['08:00'] },
                ],
            };
            const { plan } = readRecordState(context(item));
            const [widget] = widgetItems('transfem', plan, [], now, () => 'Pill', 1);
            expect(widget.times).toEqual(['08:00']);
            expect(widget.rows).toContainEqual(expect.objectContaining({ slot: skip, state: 'skipped' }));
            const untimed = { ...item, schedule: [revision, { ...item.schedule[1], clockTimes: [] }] };
            const untimedState = readRecordState(context(untimed));
            const [existingOnly] = widgetItems('transfem', untimedState.plan, [], now, () => 'Pill', 1);
            expect(existingOnly?.times).toEqual([]);
            expect(existingOnly?.rows).toContainEqual(expect.objectContaining({ slot: skip, state: 'skipped' }));
            expect(existingOnly?.rules.map(rule => rule.minuteOfDay)).toEqual([480, 1200]);
            process.env.TZ = 'Etc/GMT+12'; // March 4 22:30 at UTC-12.
            const arrival = Math.floor(Date.UTC(2026, 2, 4) / 86400000);
            expect(
                widget.rules
                    .filter(rule => rule.firstDay <= arrival && (rule.untilDay === null || arrival < rule.untilDay))
                    .map(rule => rule.minuteOfDay),
            ).toEqual([480, 1200]);
            expect(planAgenda(plan[0], [], now)?.today.map(row => [row.time, row.status])).toEqual([
                ['08:00', 'pending'],
                ['20:00', 'skipped'],
            ]);
        } finally {
            if (original === undefined) delete process.env.TZ;
            else process.env.TZ = original;
        }
    });

    it.each([
        ['Pacific/Honolulu', 'Pacific/Kiritimati', '2026-03-06', 'pending'],
        ['Pacific/Kiritimati', 'Pacific/Honolulu', '2026-03-05', 'skipped'],
    ])(
        'keeps the explicit skip on its nominal date when travelling from %s to %s',
        (source, destination, arrival, status) => {
            const original = process.env.TZ;
            try {
                process.env.TZ = source;
                const now = Date.parse('2026-03-05T19:00:00Z'); // 09:00 on opposite sides of the date line.
                const item = draftToItem(
                    { ...freshDraft(Route.oral, Ester.E2), freq: 'd1', clockTimes: ['08:00'] },
                    'travel',
                    undefined,
                    new Date('2026-03-01T00:00:00').getTime(),
                )!;
                item.outcomes = [{ slot: morning, eventId: null }];
                const [published] = widgetItems('transfem', [item], [], now, () => 'Example', 1);
                expect(localPlanDay(now)).not.toBe(arrival);
                process.env.TZ = destination;
                const row = planAgenda(item, [], now)!.today[0];
                expect(row).toMatchObject({ slot: arrival + 'T08:00', status });
                expect(published.rows.filter(r => r.state === 'skipped').map(r => r.slot)).toEqual([morning]);
            } finally {
                if (original === undefined) delete process.env.TZ;
                else process.env.TZ = original;
            }
        },
    );
    it('keeps a future manual History entry for its destination date when the app stays closed', () => {
        const original = process.env.TZ;
        try {
            process.env.TZ = 'Pacific/Kiritimati';
            const publishedAt = Date.parse('2026-03-05T19:00:00Z'); // March 6 at 09:00.
            const eventAt = Date.parse('2026-03-06T06:10:00Z'); // March 6 at 20:10.
            const history = planEvent(pill, eventId, eventAt);
            const project = (item: PlanItem) =>
                widgetItems('transfem', [item], [history], publishedAt, () => 'Pill', 1)[0];
            const widget = project(pill);
            expect(widget.historyAt).toEqual([eventAt]);
            expect(widget.unlinkedFutureAt).toEqual([eventAt]);
            const explicitlyLinked = { ...pill, outcomes: [{ slot: morning, eventId }] };
            expect(project(explicitlyLinked).unlinkedFutureAt).toEqual([]);
            process.env.TZ = 'Pacific/Honolulu'; // March 5 at 09:00 and 20:10.
            const agenda = (item: PlanItem, now: number) => planAgenda(item, [history], now)!.today;
            const [am, pm] = agenda(pill, publishedAt);
            expect(am).toMatchObject({ slot: morning, status: 'pending' });
            expect(am.scheduledEvent).toBeUndefined();
            expect(pm).toMatchObject({ slot: evening, scheduledEvent: { id: eventId } });
            expect(agenda(pill, eventAt)[1]).toMatchObject({ slot: evening, status: 'logged', event: { id: eventId } });
            expect(agenda(explicitlyLinked, publishedAt)[0]).toMatchObject({
                slot: morning,
                scheduledEvent: { id: eventId },
            });
        } finally {
            if (original === undefined) delete process.env.TZ;
            else process.env.TZ = original;
        }
    });

    it('keeps each medication and time independent and marks the morning for review at the next time', () => {
        const second = { ...pill, id: 'plan-2', ester: Ester.CPA };
        const items = widgetItems('transfem', [pill, second], [], at('08:01'), item => item.ester, 1);
        expect(items.map(i => i.times)).toEqual([
            ['08:00', '20:00'],
            ['08:00', '20:00'],
        ]);
        expect(items[0]).not.toHaveProperty('quickLog');
        expect(new Set(items.map(i => i.key)).size).toBe(2);
        expect(widgetKey('transmasc', pill)).not.toBe(key);
        expect(widgetKey('transfem', { ...pill, ester: Ester.CPA })).not.toBe(key);
        expect(items[0].rows[0]).toMatchObject({ slot: morning, state: 'pending', reviewAt: at('20:00') });
        expect(items[0].rows[1]).toMatchObject({ slot: evening, state: 'pending', reviewAt: null });
        expect(items[0].rows.some(row => row.slot === '2026-03-06T08:00')).toBe(true);
        const delayed = apply(context(), { key, slot: morning, kind: 'log' }, at('20:00'));
        expect(delayed.result).toBe('review');
        expect(delayed.data.events).toHaveLength(0);
        const logged = apply(delayed.after, { key, slot: evening, kind: 'log' });
        expect(logged.result).toBe('saved');
        expect(logged.data.plan[0].outcomes).toEqual([expect.objectContaining({ slot: evening, eventId })]);
        const secondTap = apply(logged.after, { key, slot: evening, kind: 'log' }, at('20:05') + 50, 'second-tap');
        expect(secondTap.result).toBe('stale');
        expect(secondTap.data.events.map(e => e.id)).toEqual([eventId]);
    });
    it('publishes the actual time of a future History entry for the launcher', () => {
        const recordedAt = at('08:45');
        const event = planEvent(pill, 'from-history', recordedAt);
        const project = (now: number) => widgetItems('transfem', [pill], [event], now, () => 'Pill', 1)[0].rows[0];
        const expected = { slot: morning, ms: at('08:00'), eventAt: recordedAt, eventId: event.id, undoable: false };
        expect(project(at('08:10'))).toMatchObject({ ...expected, state: 'scheduled' });
        expect(project(recordedAt)).toMatchObject({ ...expected, state: 'logged' });
    });

    it('publishes unbounded local recurrences and retains distant skips and History entries', () => {
        const skip = '2027-03-05T08:00';
        const eveningTime = new Date('2027-03-05T20:45').getTime();
        const item = { ...pill, outcomes: [{ slot: skip, eventId: null }] };
        const event = planEvent(item, 'future-dose', eveningTime);
        const [widget] = widgetItems('transfem', [item], [event], at('07:00'), () => 'Pill', 1);
        const firstDay = Date.parse(day + 'T00:00:00Z') / 86400000;
        expect(widget).toMatchObject({
            rules: [480, 1200].map(minuteOfDay => ({ firstDay, untilDay: null, intervalDays: 1, minuteOfDay })),
        });
        expect(widget.rows).toContainEqual(expect.objectContaining({ slot: skip, state: 'skipped' }));
        expect(widget.rows).toContainEqual(
            expect.objectContaining({ slot: '2027-03-05T20:00', state: 'scheduled', eventAt: eveningTime }),
        );
        expect(widget.rows.length).toBeLessThan(30);
    });

    it('keeps a distant early History entry unreserved until the live agenda counts it as taken', () => {
        const early = new Date('2027-03-05T05:00').getTime();
        const event = planEvent(pill, 'early-dose', early);
        const [widget] = widgetItems('transfem', [pill], [event], at('07:00'), () => 'Pill', 1);
        expect(widget.rows.find(row => row.slot === '2027-03-05T08:00')).toMatchObject({
            state: 'pending',
            changes: [{ at: early, state: 'logged', eventId: event.id }],
        });
    });

    it('keeps the carried time selectable and records its nominal ID after a revision at midnight in Nuuk', () => {
        const zone = process.env.TZ;
        process.env.TZ = 'America/Nuuk';
        try {
            const march28 = new Date('2026-03-28T07:00:00').getTime();
            const now = new Date('2026-03-29T00:31:00').getTime();
            const original = draftToItem(
                { ...freshDraft(Route.oral, Ester.E2), freq: 'd1', clockTimes: ['23:30'] },
                'clock-gap',
                undefined,
                march28,
            )!;
            const item = {
                ...original,
                schedule: [
                    ...original.schedule!,
                    {
                        effectiveOn: '2026-03-29',
                        firstDay: '2026-03-29',
                        everyDays: 1,
                        timesPerDay: 1,
                        clockTimes: [],
                    },
                ],
            };
            const [widget] = widgetItems('transfem', [item], [], now, () => 'Pill', 1);
            expect(widget?.times).toContain('23:30');
            const slot = '2026-03-28T23:30';
            const log: WidgetMutation = { key: widgetKey('transfem', item), slot, kind: 'log' };
            const beforeMidnight = new Date('2026-03-28T22:30:00').getTime();
            expect(apply(context(item), log, beforeMidnight).result).toBe('stale');
            expect(apply(context(item), log, now - 2 * 60_000).result).toBe('stale');
            const saved = apply(context(item), log, now);
            expect(saved.result).toBe('saved');
            expect(saved.data.plan[0].outcomes).toEqual([expect.objectContaining({ slot, eventId })]);
        } finally {
            if (zone === undefined) delete process.env.TZ;
            else process.env.TZ = zone;
        }
    });

    it('keeps infrequent doses selectable between dose days and respects a schedule change taking effect tomorrow', () => {
        const monthly = draftToItem(
            {
                ...freshDraft(Route.injection, Ester.EV),
                freq: 'e28',
                clockTimes: ['09:00'],
            },
            'injection',
            undefined,
            at('00:00'),
        )!;
        const later = widgetItems(
            'transfem',
            [monthly],
            [],
            new Date('2026-03-06T12:00').getTime(),
            () => 'Injection',
            1,
        )[0];
        expect(later.times).toEqual(['09:00']);
        expect(later.rows.map(row => row.slot)).toEqual(['2026-04-02T09:00']);
        const revised: PlanItem = {
            ...pill,
            schedule: [
                ...pill.schedule!,
                {
                    effectiveOn: '2026-03-06',
                    firstDay: '2026-03-06',
                    everyDays: 1,
                    timesPerDay: 1,
                    clockTimes: ['10:30'],
                },
            ],
            timesPerDay: 1,
        };
        const slots = widgetItems('transfem', [revised], [], at('07:00'), () => 'Pill', 1)[0].rows.map(row => row.slot);
        expect(slots).toContain(evening);
        expect(slots).toContain('2026-03-06T10:30');
        expect(slots).not.toContain('2026-03-06T08:00');
    });

    it('keeps a reviewed actual time separate from the save time and permits an explicit skip', () => {
        const mutation: WidgetMutation = { key, slot: morning, kind: 'record-earlier', takenAt: at('09:14') };
        const saved = apply(context(), mutation);
        expect(saved.data.events[0]).toMatchObject({ timeH: at('09:14') / 3600000, updatedAt: at('20:05') });
        expect(saved.data.plan[0].outcomes?.[0].slot).toBe(morning);
        expect(apply(context(), { ...mutation, takenAt: at('21:00') }).data.events).toHaveLength(0);
        expect(apply(context(), { ...mutation, takenAt: at('00:00') - 1 }).data.events).toHaveLength(0);
        const skipped = apply(context(), { key, slot: morning, kind: 'skip' });
        expect(skipped.data.plan[0].outcomes).toEqual([{ slot: morning, eventId: null }]);
        expect(skipped.data.events).toHaveLength(0);
    });
    it('logs the selected evening slot early at the actual time and keeps it undoable', () => {
        const now = at('19:00');
        const log: WidgetMutation = { key, slot: evening, kind: 'log' };
        const saved = apply(context(), log, now);
        expect(saved.result).toBe('saved');
        expect(saved.data.events[0]).toMatchObject({ timeH: now / 3600000, updatedAt: now });
        expect(saved.data.plan[0].outcomes).toMatchObject([{ slot: evening, eventId }]);
        expect(planAgenda(saved.data.plan[0], saved.data.events, now)?.today.map(row => row.status)).toEqual([
            'pending',
            'logged',
        ]);
        const rules = scheduleDoseReminders('transfem', saved.data.plan, saved.data.events, now);
        expect(rules.find(rule => rule.minuteOfDay === 20 * 60)?.excludedDays).toEqual([reminderDay(now)]);
        expect(rules.find(rule => rule.minuteOfDay === 8 * 60)?.excludedDays).toEqual([]);
        const duplicate = apply(saved.after, log, now + 1);
        expect(duplicate.result).toBe('stale');
        expect(duplicate.data).toEqual(saved.data);
        const undone = apply(saved.after, { ...log, kind: 'undo', eventId }, now + 2);
        expect(undone.result).toBe('saved');
        expect(undone.data.events).toEqual([]);
        expect(undone.data.plan[0].outcomes ?? []).toEqual([]);
    });

    it('ignores stale or future dates, changed medications, other modes and entries already covered by History', () => {
        const log: WidgetMutation = { key, slot: morning, kind: 'log' };
        const manual = planEvent(pill, 'from-history', at('08:00'));
        for (const [ctx, now] of [
            [context(), at('00:00') - 1],
            [context(), at('00:00') + 86400000],
            [context({ ...pill, ester: Ester.CPA }), at('08:01')],
            [context(pill, [], 'transmasc'), at('08:01')],
            [context(pill, [manual]), at('08:01')],
        ] as const) {
            const rejected = apply(ctx, log, now);
            expect(rejected.result).toBe('stale');
            expect(rejected.data).toEqual(readRecordState(ctx));
        }
        const before = context(pill, [manual]);
        const rejectedUndo = apply(before, { ...log, kind: 'undo', eventId: 'from-history' }, at('08:01'));
        expect(rejectedUndo.result).toBe('stale');
        expect(rejectedUndo.data).toEqual(readRecordState(before));
    });
    it('leaves imported records alone when an event ID is ambiguous', () => {
        const log: WidgetMutation = { key, slot: evening, kind: 'log' };
        const saved = apply(context(), log);
        const duplicate = { ...saved.data.events[0], route: Route.gel };
        const before = context(saved.data.plan[0], [...saved.data.events, duplicate]);
        const undo = apply(before, { ...log, kind: 'undo', eventId });
        expect(undo.result).toBe('stale');
        expect(undo.data.events.map(e => e.route)).toEqual([Route.oral, Route.gel]);
    });
    it('undoes only its saved occurrence and paired patch removal after loading the saved records again', () => {
        const patch = draftToItem(
            {
                ...freshDraft(Route.patchApply, Ester.E2),
                freq: 'd1',
                clockTimes: ['08:00'],
                replacePreviousPatch: true,
            },
            'patch',
            undefined,
            at('00:00'),
        )!;
        const previous = planEvent(patch, 'previous', at('00:00') - 86400000);
        const log: WidgetMutation = { key: widgetKey('transfem', patch), slot: morning, kind: 'log' };
        const saved = apply(context(patch, [previous]), log);
        expect(saved.data.events.map(e => e.route)).toEqual([Route.patchApply, Route.patchRemove, Route.patchApply]);
        const project = (p: PlanItem, events: DoseEvent[]) =>
            widgetItems('transfem', [p], events, at('20:06'), () => 'Patch', 1)[0].rows[0];
        expect(project(saved.data.plan[0], saved.data.events)).toMatchObject({
            state: 'logged',
            eventId,
            undoable: true,
        });
        const undo = { ...log, kind: 'undo' as const, eventId };
        expect(apply(saved.after, { ...undo, eventId: 'previous' }).data.events).toHaveLength(3);
        expect(apply(saved.after, undo).data.events).toEqual([previous]);
        const edited = saved.data.events.map(e => (e.id === eventId ? { ...e, updatedAt: at('20:06') } : e));
        expect(project(saved.data.plan[0], edited).undoable).toBeFalsy();
        expect(apply(context(saved.data.plan[0], edited), undo).data.events).toHaveLength(3);
    });
});
