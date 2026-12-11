import { describe, expect, it } from 'vitest';
import { Ester, Route, type DoseEvent } from '../logic';
import {
    buildCompleteBackupBundleFromStorage,
    inspectCompleteBackupBundle,
    mergeCompleteBackupBundleToStorage,
    replaceCompleteBackupBundleToStorage,
} from '../src/utils/backupBundle';
import { mergeImportedDataToStorage, processImportedDataToStorage } from '../src/utils/backupImport';
import { applySyncedStateToStorage, buildExportPayloadFromStorage, modeKeyFor } from '../src/utils/backupState';
import { mergeSyncStates, normalizeSyncState } from '../src/utils/syncMerge';
import { MemoryStorage } from './memoryStorage';

const legacy = {
    id: 'synthetic-legacy-dose',
    route: Route.oral,
    ester: Ester.E2,
    timeH: 500_000,
    doseMG: 2,
    extras: {},
    updatedAt: 1_000,
};
const reconstructed = { ...legacy, id: 'synthetic-reconstructed-dose', reconstructedBatchId: '01' };
const events = [reconstructed, legacy];
const createdAt = '2030-01-01T00:00:00.000Z';
const context = {
    owner: 'synthetic-user',
    mode: 'transfem' as const,
    now: Date.parse(createdAt),
    active: {
        events: [],
        labResults: [],
        doseTemplates: [],
        quickDoses: [],
        supplies: [],
        plan: [],
        weight: 70,
        birthYear: null,
        pkParams: null,
        calibrationMethod: 'off' as const,
        calibrationHistoryMode: 'retrospective' as const,
    },
};
const eventsKey = modeKeyFor(context.owner, context.mode, 'events');

const completeExport = (events: DoseEvent[]) =>
    buildCompleteBackupBundleFromStorage(
        new MemoryStorage(),
        context.owner,
        context.mode,
        { ...context.active, events },
        createdAt,
        context.now,
    );

describe('reconstructed dose batch IDs', () => {
    it.each([
        ['merge', mergeCompleteBackupBundleToStorage],
        ['replace', replaceCompleteBackupBundleToStorage],
    ] as const)('round-trips through complete backup %s with a legacy dose', (_strategy, restore) => {
        const storage = new MemoryStorage();
        restore(JSON.parse(JSON.stringify(completeExport(events))), { ...context, storage });
        expect(JSON.parse(storage.getItem(eventsKey)!)).toStrictEqual(events);
    });

    it.each([
        ['merge', mergeImportedDataToStorage],
        ['replace', processImportedDataToStorage],
    ] as const)('round-trips through records-only backup %s with a legacy dose', (_strategy, restore) => {
        const payload = buildExportPayloadFromStorage(
            new MemoryStorage(),
            context.owner,
            context.mode,
            { ...context.active, events },
            createdAt,
        );
        const target = { ...context, storage: new MemoryStorage() };
        expect(restore(JSON.parse(JSON.stringify(payload)), target, { now: context.now }).events).toStrictEqual(events);
        const flat = { meta: { version: 1 }, events: payload.events };
        expect(restore(JSON.parse(JSON.stringify(flat)), target, { now: context.now }).events).toStrictEqual(events);
    });

    it('reports an invalid batch ID in a complete backup', () => {
        const bundle = completeExport([legacy]);
        const malformed = { ...legacy, reconstructedBatchId: 1 };
        const raw = { ...bundle, modes: { ...bundle.modes, transfem: { events: [malformed] } } };
        expect(inspectCompleteBackupBundle(raw, { ...context, storage: new MemoryStorage() }).blocked).toContain(
            'transfem.events',
        );
    });

    it('applies a batch ID when the other device has the same dose without one', () => {
        const oldCopy = { ...legacy, id: reconstructed.id };
        const local = normalizeSyncState({ events: [oldCopy] });
        const remote = normalizeSyncState({ modes: { transfem: { events: [reconstructed] } } });
        const merged = mergeSyncStates(local, remote);
        expect(merged.localChanged).toBe(true);
        expect(merged.remoteStale).toBe(false);

        const storage = new MemoryStorage();
        applySyncedStateToStorage(storage, context.owner, context.mode, merged.merged, context.now);
        expect(JSON.parse(storage.getItem(eventsKey)!)).toStrictEqual([reconstructed]);
    });

    it('preserves a batch ID through a newer legacy edit', () => {
        const edited = { ...legacy, id: reconstructed.id, doseMG: 3, updatedAt: 2_000 };
        const tagged = normalizeSyncState({ events: [reconstructed] });
        const untagged = normalizeSyncState({ events: [edited] });
        const expected = [{ ...edited, reconstructedBatchId: '01' }];
        expect(mergeSyncStates(tagged, untagged).merged.modes.transfem.events).toStrictEqual(expected);
        expect(mergeSyncStates(untagged, tagged).merged.modes.transfem.events).toStrictEqual(expected);
    });

    it('distinguishes numeric-looking batch IDs when merging dose records', () => {
        const local = normalizeSyncState({ events: [reconstructed] });
        const edited = { ...reconstructed, reconstructedBatchId: '1', updatedAt: 2_000 };
        const remote = normalizeSyncState({ events: [edited] });
        const merged = mergeSyncStates(local, remote);
        expect(merged.localChanged).toBe(true);
        expect(merged.merged.modes.transfem.events).toStrictEqual([edited]);
    });
});
