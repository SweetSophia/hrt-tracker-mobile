import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordController } from '../../src/application/recordController';
import { patchRemovalPairs, resolvePatchWearH } from '../../src/domain/shared/patch';
import { Ester, ExtraKey, Route, type DoseEvent } from '../../src/domain/types';
import { WebRecordStore } from '../../src/platform/web/recordStore';
import { planEdit, planPatchReplacement, readRecordState } from '../../src/records/commands';
import {
    planHistoricalBatch,
    prepareHistoricalBatch,
    reviewHistoricalDoses,
} from '../../src/records/historicalCommands';
import type { HistoricalDosePeriod } from '../../src/utils/historicalDoses';
import { MemoryStorage } from '../memoryStorage';

const HOUR_MS = 3_600_000;
const monday = Date.parse('2024-07-01T08:00:00Z');
const thursday = monday + 72 * HOUR_MS;
const patchDose = {
    route: Route.patchApply,
    ester: Ester.E2,
    doseMG: 0,
    extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 72 },
};
const application = (id: string, at: number): DoseEvent => ({ ...patchDose, id, timeH: at / HOUR_MS });
const legacyRemoval = (at: number): DoseEvent => ({
    id: 'legacy-removal',
    timeH: at / HOUR_MS,
    route: Route.patchRemove,
    ester: Ester.E2,
    doseMG: 0,
    extras: {},
});

async function start() {
    const controller = new RecordController(new WebRecordStore(new MemoryStorage(), 'web'));
    await controller.activate({ backend: 'web', owner: 'local', mode: 'transfem' });
    const context = () => {
        const state = controller.getState();
        if (state.status !== 'ready') throw new Error('Expected an active record context');
        return state;
    };
    const add = (records: DoseEvent[], at: number) =>
        controller.dispatch(c => planEdit(c, { kind: 'events', action: 'add', records }, at));
    const replace = (at: number) =>
        controller.dispatch(c => planPatchReplacement(c, [application('new-patch', at)], ['new-removal'], at));
    return { controller, context, add, replace };
}

async function saveMondayPatch({ controller, context }: Awaited<ReturnType<typeof start>>) {
    const period: HistoricalDosePeriod = {
        id: 'monday',
        startsOn: '2024-07-01',
        throughOn: '2024-07-01',
        everyDays: 1,
        clockTimes: ['08:00'],
        dose: patchDose,
    };
    const savedAt = monday + HOUR_MS;
    const review = reviewHistoricalDoses(context(), [period], {}, savedAt);
    let id = 0;
    const batch = prepareHistoricalBatch(review, () => `historical-${++id}`, savedAt);
    await controller.dispatch(c => planHistoricalBatch(c, batch, savedAt));
    return batch.records[0].id;
}

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

describe('live patch replacement after historical reconstruction', () => {
    it('replaces the live patch when an expired reconstruction is also within removal grace', async () => {
        const log = await start();
        const reconstructedId = await saveMondayPatch(log);
        const current = application('thursday-patch', thursday);
        await log.add([current], thursday);

        const replacementAt = thursday + 12 * HOUR_MS;
        await log.replace(replacementAt);

        const events = readRecordState(log.context()).events;
        expect(events.find(event => event.id === 'new-removal')?.patchApplicationId).toBe(current.id);
        expect(
            resolvePatchWearH(
                events.find(event => event.id === reconstructedId)!,
                events,
            ),
        ).toBe(72);
        expect(
            resolvePatchWearH(
                events.find(event => event.id === current.id)!,
                events,
            ),
        ).toBe(12);
    });

    it.each([
        { hours: 72, when: 'at the recorded wear end' },
        { hours: 120, when: 'past the removal grace window' },
    ])('leaves a completed reconstruction alone $when', async ({ hours }) => {
        const log = await start();
        const reconstructedId = await saveMondayPatch(log);
        const at = monday + hours * HOUR_MS;

        const { result } = await log.replace(at);
        expect(result).toEqual(['new-patch']);
        // The same old application is still eligible for pairing with an actual recorded removal.
        const inferred = legacyRemoval(at);
        const events = readRecordState(log.context()).events;
        expect(patchRemovalPairs([...events, inferred]).get(inferred)?.id).toBe(reconstructedId);
    });

    it('can replace a reconstruction before its recorded wear has elapsed', async () => {
        const log = await start();
        const reconstructedId = await saveMondayPatch(log);
        await log.replace(thursday - HOUR_MS);

        const events = readRecordState(log.context()).events;
        expect(events.find(event => event.id === 'new-removal')?.patchApplicationId).toBe(reconstructedId);
    });
});

describe('historical patch pairing at a spring-forward time tie', () => {
    const period: HistoricalDosePeriod = {
        id: 'spring',
        startsOn: '2024-03-10',
        throughOn: '2024-03-10',
        everyDays: 1,
        clockTimes: ['02:30', '03:30'],
        dose: patchDose,
    };
    const at = Date.parse('2024-03-10T10:30:00Z');
    const end = at + 24 * HOUR_MS;
    const now = end + HOUR_MS;
    const secondSlot = 'spring:2024-03-10T03:30';
    const allowConflicts = new Set([secondSlot]);
    const batchAt = (log: Awaited<ReturnType<typeof start>>, removals?: ReadonlyMap<string, number>) => {
        const review = reviewHistoricalDoses(log.context(), [period], { allowConflicts, removals }, now);
        let id = 0;
        return prepareHistoricalBatch(review, () => `0${++id}-saved`, now);
    };

    it.each(['a-existing', 'z-existing'])('blocks reassignment at review for existing ID %s', async existingId => {
        vi.stubEnv('TZ', 'America/Los_Angeles');
        const log = await start();
        await log.add([application(existingId, at), legacyRemoval(end)], now);

        const attempt = () => planHistoricalBatch(log.context(), batchAt(log), now);
        expect(attempt).toThrow('An existing patch removal would be reassigned.');
    });

    it('blocks an unlinked removal that could take either of two new tied patches', async () => {
        vi.stubEnv('TZ', 'America/Los_Angeles');
        const log = await start();
        await log.add([legacyRemoval(end)], now);

        const review = reviewHistoricalDoses(
            log.context(),
            [period],
            { allowConflicts, removals: new Map([[secondSlot, now]]) },
            now,
        );
        const ids = ['batch', 'z-first', 'a-second', 'linked-end'];
        const attempt = () =>
            planHistoricalBatch(
                log.context(),
                prepareHistoricalBatch(review, () => ids.shift()!, now),
                now,
            );
        expect(attempt).toThrow('An existing patch removal would be reassigned.');
    });

    it('can save the tie when a linked end takes the proposal out of contention first', async () => {
        vi.stubEnv('TZ', 'America/Los_Angeles');
        const log = await start();
        const original = application('z-existing', at);
        const inferredEnd = legacyRemoval(end);
        await log.add([original, inferredEnd], now);

        const batch = batchAt(log, new Map([[secondSlot, end]]));
        await log.controller.dispatch(c => planHistoricalBatch(c, batch, now));

        const events = readRecordState(log.context()).events;
        const pairs = patchRemovalPairs(events);
        expect(pairs.get(events.find(event => event.id === inferredEnd.id)!)?.id).toBe(original.id);
        expect(pairs.get(events.find(event => event.id === batch.records[1].id)!)?.id).toBe(batch.records[0].id);
    });
});
