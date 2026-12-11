import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Ester, ExtraKey, Route, type DoseEvent } from '../src/domain/types';
import {
    buildHistoricalDosePreview,
    type HistoricalDosePeriod,
    type HistoricalDosePreview,
} from '../src/utils/historicalDoses';

const HOUR_MS = 3_600_000;
const reviewedAt = Date.parse('2024-07-08T12:00:00Z');
const oral = { route: Route.oral, ester: Ester.E2, doseMG: 1, extras: {} };

function period(overrides: Partial<HistoricalDosePeriod> = {}): HistoricalDosePeriod {
    return {
        id: 'daily',
        startsOn: '2024-07-01',
        throughOn: '2024-07-01',
        everyDays: 1,
        clockTimes: ['08:00'],
        dose: oral,
        ...overrides,
    };
}

function rows(preview: HistoricalDosePreview) {
    if (!preview.ok) throw new Error(`Invalid preview: ${preview.reason}`);
    return preview.rows;
}

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

describe('historical dose preview', () => {
    it('expands a gel-to-patch switch through the inclusive end of each period', () => {
        const gel = period({
            id: 'gel',
            startsOn: '2024-06-29',
            throughOn: '2024-06-30',
            dose: { ...oral, route: Route.gel },
        });
        const patch = period({
            id: 'patch',
            throughOn: '2024-07-04',
            everyDays: 3,
            dose: {
                ...oral,
                route: Route.patchApply,
                doseMG: 0,
                extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 72 },
            },
        });
        const result = rows(buildHistoricalDosePreview([gel, patch], [], reviewedAt));
        expect(result.map(r => [r.slot, r.dose.route])).toEqual([
            ['2024-06-29T08:00', Route.gel],
            ['2024-06-30T08:00', Route.gel],
            ['2024-07-01T08:00', Route.patchApply],
            ['2024-07-04T08:00', Route.patchApply],
        ]);
        expect(result.every(r => r.status === 'ready')).toBe(true);
    });

    it('allocates an existing dose once and leaves the other clock time available to omit', () => {
        const logged: DoseEvent = {
            ...oral,
            id: 'logged',
            timeH: Date.parse('2024-07-01T08:00:28Z') / HOUR_MS,
        };
        const draft = period({ clockTimes: ['08:00', '20:00'] });
        const available = rows(buildHistoricalDosePreview([draft], [logged], reviewedAt));
        expect(available.map(r => r.status)).toEqual(['duplicate', 'ready']);
        const omitted = rows(
            buildHistoricalDosePreview([draft], [logged], reviewedAt, {
                omitted: new Set(['daily:2024-07-01T20:00']),
            }),
        );
        expect(omitted.map(r => r.status)).toEqual(['duplicate', 'omitted']);
    });

    it('surfaces a same-day overlap before allowing it to be included', () => {
        const logged: DoseEvent = {
            ...oral,
            id: 'logged',
            doseMG: 2,
            timeH: Date.parse('2024-07-01T08:35:00Z') / HOUR_MS,
        };
        const [possibleOverlap] = rows(buildHistoricalDosePreview([period()], [logged], reviewedAt));
        expect(possibleOverlap.status).toBe('conflict');
        expect(possibleOverlap.existing?.id).toBe('logged');
        const [confirmed] = rows(
            buildHistoricalDosePreview([period()], [logged], reviewedAt, {
                allowConflicts: new Set([possibleOverlap.key]),
            }),
        );
        expect(confirmed.status).toBe('ready');
    });

    it('matches each overlapping slot once before assigning nearby logged doses', () => {
        const draft = period({ clockTimes: ['08:00', '10:00'] });
        const overlap = period({ id: 'overlap' });
        const logged = ['08:10', '08:50'].map(clock => ({
            ...oral,
            id: clock,
            timeH: Date.parse(`2024-07-01T${clock}:00Z`) / HOUR_MS,
        }));
        const preview = rows(buildHistoricalDosePreview([draft, overlap], logged, reviewedAt));

        expect(preview.map(row => [row.key, row.status, row.existing?.id])).toEqual([
            ['daily:2024-07-01T08:00', 'conflict', '08:10'],
            ['overlap:2024-07-01T08:00', 'duplicate', undefined],
            ['daily:2024-07-01T10:00', 'conflict', '08:50'],
        ]);
    });

    it('requires confirmation for a different amount in an already logged minute regardless of period order', () => {
        const logged = { ...oral, id: 'existing', timeH: Date.parse('2024-07-01T08:00:00Z') / HOUR_MS };
        for (const [exactId, otherId] of [
            ['a', 'z'],
            ['z', 'a'],
        ]) {
            const draft = [period({ id: otherId, dose: { ...oral, doseMG: 2 } }), period({ id: exactId })];
            const preview = rows(buildHistoricalDosePreview(draft, [logged], reviewedAt));
            const other = preview.find(row => row.dose.doseMG === 2)!;
            expect(other.status).toBe('conflict');
            expect(other.existing?.id).toBe(logged.id);
            expect(preview.find(row => row.dose.doseMG === 1)?.status).toBe('duplicate');
        }
    });

    it('keeps the local clock before and after a daylight-saving gap', () => {
        vi.stubEnv('TZ', 'America/Los_Angeles');
        const draft = period({ startsOn: '2024-03-09', throughOn: '2024-03-11', clockTimes: ['02:30'] });
        const preview = rows(buildHistoricalDosePreview([draft], [], reviewedAt));
        expect(preview.map(r => new Date(r.timeMs).toISOString())).toEqual([
            '2024-03-09T10:30:00.000Z',
            '2024-03-10T10:30:00.000Z',
            '2024-03-11T09:30:00.000Z',
        ]);
        expect(preview.map(r => r.adjusted)).toEqual([false, true, false]);
    });

    it('lets the user review both scheduled doses when a spring-forward gap makes them coincide', () => {
        vi.stubEnv('TZ', 'America/Los_Angeles');
        const draft = period({ startsOn: '2024-03-10', throughOn: '2024-03-10', clockTimes: ['02:30', '03:30'] });
        const preview = rows(buildHistoricalDosePreview([draft], [], reviewedAt));
        expect(preview.map(row => row.status)).toEqual(['ready', 'conflict']);
        expect(preview[0].timeMs).toBe(preview[1].timeMs);
        const chosen = rows(
            buildHistoricalDosePreview([draft], [], reviewedAt, { allowConflicts: new Set([preview[1].key]) }),
        );
        expect(chosen.map(row => row.status)).toEqual(['ready', 'ready']);
    });

    it('shows a future clock time on the last day without including it', () => {
        const draft = period({ startsOn: '2024-07-08', throughOn: '2024-07-08', clockTimes: ['08:00', '20:00'] });
        expect(rows(buildHistoricalDosePreview([draft], [], reviewedAt)).map(r => r.status)).toEqual([
            'ready',
            'future',
        ]);
    });

    it('does not match historical proposals to doses logged after review time', () => {
        const draft = period({ startsOn: '2024-07-08', throughOn: '2024-07-08', clockTimes: ['08:00', '20:00'] });
        const future = { ...oral, id: 'evening', timeH: Date.parse('2024-07-08T20:00:00Z') / HOUR_MS };
        const preview = rows(buildHistoricalDosePreview([draft], [future], reviewedAt));

        expect(preview.map(row => [row.status, row.existing?.id])).toEqual([
            ['ready', undefined],
            ['future', undefined],
        ]);
    });

    it('refuses invalid dates and intervals', () => {
        expect(buildHistoricalDosePreview([period({ startsOn: '2024-02-30' })], [], reviewedAt)).toMatchObject({
            ok: false,
            reason: 'dates',
        });
        expect(buildHistoricalDosePreview([period({ everyDays: 1.25 })], [], reviewedAt)).toMatchObject({
            ok: false,
            reason: 'schedule',
        });
    });

    it('refuses an instant before the format supported by backups', () => {
        vi.stubEnv('TZ', 'Europe/Berlin');
        const draft = period({ startsOn: '1970-01-01', throughOn: '1970-01-01', clockTimes: ['00:30'] });
        expect(buildHistoricalDosePreview([draft], [], reviewedAt)).toMatchObject({ ok: false, reason: 'dates' });
        const first = rows(buildHistoricalDosePreview([{ ...draft, clockTimes: ['01:00'] }], [], reviewedAt));
        expect(first[0].timeMs).toBe(0);
    });

    it('flags a proposed patch end that an earlier logged removal would override', () => {
        const draft = period({
            id: 'patch',
            dose: {
                route: Route.patchApply,
                ester: Ester.E2,
                doseMG: 0,
                extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 72 },
            },
        });
        const existingRemoval: DoseEvent = {
            ...oral,
            id: 'removed-earlier',
            route: Route.patchRemove,
            doseMG: 0,
            timeH: Date.parse('2024-07-02T08:00:00Z') / HOUR_MS,
        };
        const choices = { removals: new Map([['patch:2024-07-01T08:00', Date.parse('2024-07-03T08:00:00Z')]]) };
        expect(buildHistoricalDosePreview([draft], [existingRemoval], reviewedAt, choices)).toEqual({
            ok: false,
            reason: 'removal_conflict',
        });
    });

    it('flags an application that would take an existing patch’s removal and allows a distinct confirmed end', () => {
        const draft = period({
            id: 'patch',
            startsOn: '2024-07-04',
            throughOn: '2024-07-04',
            dose: {
                route: Route.patchApply,
                ester: Ester.E2,
                doseMG: 0,
                extras: { [ExtraKey.releaseRateUGPerDay]: 50, [ExtraKey.patchWearH]: 72 },
            },
        });
        const application: DoseEvent = {
            ...draft.dose,
            id: 'existing-apply',
            timeH: Date.parse('2024-07-05T08:00:00Z') / HOUR_MS,
            extras: { [ExtraKey.releaseRateUGPerDay]: 50 },
        };
        const removal: DoseEvent = {
            ...oral,
            id: 'existing-removal',
            route: Route.patchRemove,
            doseMG: 0,
            timeH: Date.parse('2024-07-08T08:00:00Z') / HOUR_MS,
        };
        const recorded = [application, removal];
        expect(buildHistoricalDosePreview([draft], recorded, reviewedAt)).toMatchObject({
            ok: true,
            reassignsPatchRemoval: true,
        });
        const beforeRemoval = Date.parse('2024-07-08T07:00:00Z');
        expect(buildHistoricalDosePreview([draft], recorded, beforeRemoval)).toMatchObject({
            ok: true,
            reassignsPatchRemoval: true,
        });
        const end = Date.parse('2024-07-07T08:00:00Z');
        const choices = { removals: new Map([['patch:2024-07-04T08:00', end]]) };
        const resolved = buildHistoricalDosePreview([draft], recorded, reviewedAt, choices);
        expect(rows(resolved)[0].removalTimeMs).toBe(end);
        expect(resolved).not.toHaveProperty('reassignsPatchRemoval', true);
        const unpaired = buildHistoricalDosePreview([draft], [removal], reviewedAt);
        expect(rows(unpaired)[0].status).toBe('ready');
        expect(unpaired).not.toHaveProperty('reassignsPatchRemoval', true);
    });

    it('bounds a multi-year preview before allocating an unbounded dose list', () => {
        expect(
            buildHistoricalDosePreview([period({ startsOn: '2000-01-01', throughOn: '2024-07-08' })], [], reviewedAt),
        ).toMatchObject({ ok: false, reason: 'limit' });
    });
});
