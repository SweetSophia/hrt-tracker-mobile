import { describe, expect, it } from 'vitest';
import { Ester, Route, type DoseEvent, type HRTMode } from '../../src/domain/types';
import { readRecordState } from '../../src/records/commands';
import { planWidgetMutation } from '../../src/records/widgetCommands';
import { PREFERENCES_NAMESPACE, recordNamespace } from '../../src/records/scope';
import type { RecordContext } from '../../src/records/snapshot';
import { draftToItem, freshDraft, planEvent, type PlanItem } from '../../src/utils/plan';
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

function apply(before: RecordContext, mutation: WidgetMutation, now = at('20:05'), newId = eventId) {
    const { changes, result } = planWidgetMutation(before, mutation, newId, now);
    const snapshots = { ...before.snapshots };
    for (const change of changes) {
        const entries = { ...snapshots[change.namespace].entries, ...change.puts };
        for (const removed of change.removes) delete entries[removed];
        snapshots[change.namespace] = { revision: snapshots[change.namespace].revision + 1, entries };
    }
    const after = { ...before, snapshots };
    return { result, after, data: readRecordState(after) };
}

describe('scheduled dose widgets', () => {
    it('distinguishes explicit outcomes from a manual History match before a time-zone change', () => {
        const recorded = at('08:01');
        const event = planEvent(pill, eventId, recorded);
        const project = (item: PlanItem) => widgetItems('transfem', [item], [event], recorded, () => 'Example')[0];
        expect(project(pill).historyAt).toEqual([recorded]);
        expect(project(pill).rows[0]).not.toHaveProperty('linked');
        expect(project({ ...pill, outcomes: [{ slot: morning, eventId }] }).rows[0]).toMatchObject({
            slot: morning,
            eventId,
            linked: true,
        });
    });
    it('keeps each medication and time independent and marks the morning for review at the next time', () => {
        const second = { ...pill, id: 'plan-2', ester: Ester.CPA };
        const items = widgetItems('transfem', [pill, second], [], at('08:01'), item => item.ester);
        expect(items.map(i => i.times)).toEqual([
            ['08:00', '20:00'],
            ['08:00', '20:00'],
        ]);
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
        const project = (now: number) => widgetItems('transfem', [pill], [event], now, () => 'Pill')[0].rows[0];
        const expected = { slot: morning, ms: at('08:00'), eventAt: recordedAt, eventId: event.id, undoable: false };
        expect(project(at('08:10'))).toMatchObject({ ...expected, state: 'scheduled' });
        expect(project(recordedAt)).toMatchObject({ ...expected, state: 'logged' });
    });

    it('publishes unbounded local recurrences and retains distant skips and History entries', () => {
        const skip = '2027-03-05T08:00';
        const eveningTime = new Date('2027-03-05T20:45').getTime();
        const item = { ...pill, outcomes: [{ slot: skip, eventId: null }] };
        const event = planEvent(item, 'future-dose', eveningTime);
        const [widget] = widgetItems('transfem', [item], [event], at('07:00'), () => 'Pill');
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
        const [widget] = widgetItems('transfem', [pill], [event], at('07:00'), () => 'Pill');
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
            const [widget] = widgetItems('transfem', [item], [], now, () => 'Pill');
            expect(widget?.times).toContain('23:30');
            const slot = '2026-03-28T23:30';
            const saved = apply(context(item), { key: widgetKey('transfem', item), slot, kind: 'log' }, now);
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
        const slots = widgetItems('transfem', [revised], [], at('07:00'), () => 'Pill')[0].rows.map(row => row.slot);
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
    it('ignores stale days, early taps, changed medications, other modes and entries already covered by History', () => {
        const log: WidgetMutation = { key, slot: morning, kind: 'log' };
        for (const [ctx, now] of [
            [context(), at('07:59')],
            [context(), at('00:00') + 86400000],
            [context({ ...pill, ester: Ester.CPA }), at('08:01')],
            [context(pill, [], 'transmasc'), at('08:01')],
        ] as const)
            expect(apply(ctx, log, now).data.events).toHaveLength(0);
        const manual = planEvent(pill, 'from-history', at('08:00'));
        expect(apply(context(pill, [manual]), log, at('08:01')).data.events).toEqual([manual]);
        expect(
            apply(context(pill, [manual]), { ...log, kind: 'undo', eventId: 'from-history' }, at('08:01')).data.events,
        ).toEqual([manual]);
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
            widgetItems('transfem', [p], events, at('20:06'), () => 'Patch')[0].rows[0];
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
