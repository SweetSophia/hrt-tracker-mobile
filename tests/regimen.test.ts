import { describe, expect, it } from 'vitest';
import { Ester, Route } from '../logic';
import { adherenceOf, detectRegimens, dosesAhead, regimenMatches, supplyStatus } from '../src/utils/regimen';

const h = (iso: string) => new Date(iso).getTime() / 3600000;

const dose = (id: string, iso: string, doseMG: number) => ({
    id,
    route: Route.injection,
    ester: Ester.EV,
    doseMG,
    timeH: h(iso),
    extras: {},
});

describe('detectRegimens', () => {
    it('infers cadence and scheduled doses only from individually logged events', () => {
        const nowH = h('2026-03-06T12:00:00Z');
        const logged = [1, 3, 5, 9].map(day => dose(`logged-${day}`, `2026-03-0${day}T08:00:00Z`, 5));
        const reconstructed = [2, 4, 6, 8].map(day => ({
            ...dose(`reconstructed-${day}`, `2026-03-0${day}T08:00:00Z`, 5),
            reconstructedBatchId: 'batch',
        }));

        const regimens = detectRegimens(logged, nowH);
        expect(regimens).toHaveLength(1);
        expect(detectRegimens(reconstructed, nowH)).toEqual([]);
        expect(detectRegimens([...logged, ...reconstructed], nowH)).toEqual(regimens);
    });

    it('keeps one weekly regimen when the logged amount drifts slightly', () => {
        const nowH = h('2026-10-26T02:53:00+08:00');
        const events = [
            dose('a', '2026-10-24T15:59:00+08:00', 4.9),
            dose('b', '2026-10-17T21:47:00+08:00', 5),
            dose('c', '2026-10-11T13:04:00+08:00', 5),
            dose('d', '2026-10-04T16:18:00+08:00', 4.8),
            dose('e', '2026-09-28T00:21:00+08:00', 5),
            dose('f', '2026-09-20T15:02:00+08:00', 5),
            dose('g', '2026-09-13T12:29:00+08:00', 5),
        ];

        const regimens = detectRegimens(events, nowH);

        expect(regimens).toHaveLength(1);
        const regimen = regimens[0];
        expect(regimen.doseMG).toBe(4.9);
        expect(regimen.lastH).toBe(h('2026-10-24T15:59:00+08:00'));
        expect(regimens.every(r => events.every(e => regimenMatches(r, e)))).toBe(true);

        const ahead = dosesAhead(regimens, nowH, nowH + 14 * 24);
        expect(ahead.some(e => e.id.startsWith('due-'))).toBe(false);
        expect(ahead.every(e => e.timeH > nowH)).toBe(true);
    });

    it('keeps genuinely different strengths on the same route apart', () => {
        const nowH = h('2026-10-26T00:00:00+08:00');
        const events = Array.from({ length: 5 }, (_, day) => [
            dose(`m${day}`, `2026-10-${String(21 + day).padStart(2, '0')}T09:00:00+08:00`, 2),
            dose(`e${day}`, `2026-10-${String(21 + day).padStart(2, '0')}T21:00:00+08:00`, 4),
        ]).flat();

        const regimens = detectRegimens(events, nowH);

        expect(regimens.map(r => r.doseMG).sort()).toEqual([2, 4]);
        expect(regimens.map(r => r.intervalH).sort()).toEqual([24, 24]);
    });
});

it('keeps a reconstructed dose from filling a missed dose in untimed adherence', () => {
    const nowH = h('2026-03-06T08:00:00Z');
    const logged = [1, 2, 4, 5].map(day => dose(`logged-${day}`, `2026-03-0${day}T08:00:00Z`, 5));
    const reconstructed = {
        ...dose('reconstructed', '2026-03-03T08:00:00Z', 5),
        reconstructedBatchId: 'batch',
    };
    const [regimen] = detectRegimens(logged, nowH);

    expect(adherenceOf(regimen, [...logged, reconstructed])).toEqual({ missRate: 0.25, jitterSdH: 0 });
});

it('depletes stock for a logged patch application alongside reconstructed patch history', () => {
    const logged = {
        ...dose('logged', '2026-03-05T08:00:00Z', 0),
        route: Route.patchApply,
        ester: Ester.E2,
    };
    const application = {
        ...logged,
        id: 'reconstructed-application',
        timeH: h('2026-03-03T08:00:00Z'),
        reconstructedBatchId: 'batch',
    };
    const removal = {
        ...application,
        id: 'reconstructed-removal',
        route: Route.patchRemove,
        timeH: logged.timeH,
        patchApplicationId: application.id,
    };
    const supply = {
        id: 'stock',
        route: logged.route,
        ester: logged.ester,
        count: 3,
        pack: { kind: 'patch' as const },
        startedAt: Date.parse('2026-03-01T00:00:00Z'),
    };

    expect(supplyStatus(supply, [application, removal, logged], [], logged.timeH)).toMatchObject({
        used: 1,
        remaining: 2,
    });
});
