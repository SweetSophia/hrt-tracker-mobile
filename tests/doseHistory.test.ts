import { expect, it } from 'vitest';
import { Ester, ExtraKey, Route, type DoseEvent } from '../src/domain/types';
import { sortDoseHistory } from '../src/utils/doseHistory';

it('keeps same-time applications and their removals in a consistent order across restored permutations', () => {
    const timeH = 100;
    const previous: DoseEvent = {
        id: 'z-old',
        route: Route.patchApply,
        ester: Ester.E2,
        timeH,
        doseMG: 0,
        extras: { [ExtraKey.releaseRateUGPerDay]: 50 },
    };
    const replacement = { ...previous, id: 'a-replacement', extras: { [ExtraKey.releaseRateUGPerDay]: 100 } };
    const current = { ...replacement, id: 'current' };
    const removal = (id: string, application: DoseEvent): DoseEvent => ({
        ...previous,
        id,
        route: Route.patchRemove,
        extras: {},
        patchApplicationId: application.id,
    });
    const removedPrevious = removal('removed-old', previous);
    const removedReplacement = removal('removed-replacement', replacement);
    const expected = [previous, removedPrevious, replacement, removedReplacement, current];

    for (const restored of [
        [current, removedReplacement, replacement, removedPrevious, previous],
        [previous, removedPrevious, replacement, removedReplacement, current],
        [replacement, removedPrevious, current, previous, removedReplacement],
    ]) {
        expect(sortDoseHistory(restored)).toEqual(expected);
    }
});
