import { patchRemovalPairs } from '../domain/shared/patch';
import { ExtraKey, type DoseEvent } from '../domain/types';

function orderPatchChanges(events: DoseEvent[]) {
    // At an identical time, the records identify the pairs but give no order
    // between them. Sort by visible patch details before comparing IDs, which
    // are randomized when a History is shared.
    const pairs = [...patchRemovalPairs(events)].sort(
        ([, a], [, b]) =>
            a.timeH - b.timeH ||
            String(a.ester).localeCompare(String(b.ester)) ||
            (a.extras?.[ExtraKey.releaseRateUGPerDay] ?? 0) - (b.extras?.[ExtraKey.releaseRateUGPerDay] ?? 0) ||
            a.doseMG - b.doseMG ||
            (a.extras?.[ExtraKey.patchWearH] ?? 0) - (b.extras?.[ExtraKey.patchWearH] ?? 0) ||
            String(a.id).localeCompare(String(b.id)),
    );
    const tieOrder = new Map<DoseEvent, number>();
    let order = 0;
    for (const [removal, application] of pairs) {
        // A patch applied and removed at this time belongs immediately before its own removal.
        if (application.timeH === removal.timeH) tieOrder.set(application, order++);
        tieOrder.set(removal, order++);
    }
    return (event: DoseEvent) => tieOrder.get(event) ?? order;
}

/** Sort newest first and show linked patch removals before any fresh applications at the same time. */
export function sortDoseHistory<T extends DoseEvent>(events: T[]): T[] {
    let orderPatch: ReturnType<typeof orderPatchChanges> | undefined;
    return [...events].sort((a, b) => {
        const byTime = b.timeH - a.timeH;
        if (byTime) return byTime;
        orderPatch ??= orderPatchChanges(events);
        return orderPatch(a) - orderPatch(b);
    });
}
