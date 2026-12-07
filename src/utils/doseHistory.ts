import { patchRemovalPairs } from '../domain/shared/patch';
import type { DoseEvent } from '../domain/types';

function orderPatchChanges(events: DoseEvent[]) {
    const tieOrder = new Map<DoseEvent, number>();
    let order = 1;
    for (const [removal, application] of patchRemovalPairs(events)) {
        if (application.timeH < removal.timeH) {
            tieOrder.set(removal, 0);
            continue;
        }
        // A patch applied and removed at this time belongs immediately before its own removal.
        tieOrder.set(application, order++);
        tieOrder.set(removal, order++);
    }
    return (event: DoseEvent) => tieOrder.get(event) ?? order;
}

/** Sort newest first and show linked patch removals before any fresh applications at the same time. */
export function sortDoseHistory(events: DoseEvent[]): DoseEvent[] {
    let orderPatch: ReturnType<typeof orderPatchChanges> | undefined;
    return [...events].sort((a, b) => {
        const byTime = b.timeH - a.timeH;
        if (byTime) return byTime;
        orderPatch ??= orderPatchChanges(events);
        return orderPatch(a) - orderPatch(b);
    });
}
