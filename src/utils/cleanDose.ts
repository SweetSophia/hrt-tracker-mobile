const nearbyMicrogramDose = (mg: number): number | undefined => {
    const micrograms = Math.round(mg * 1000) / 1000;
    if (micrograms !== 0 && Math.abs(micrograms - mg) <= Math.abs(mg) * 1e-4) return micrograms;
};

/**
 * Tidy a stored dose in mg without changing what it means.
 *
 * Doses saved by converting through the E2-equivalent field picked up a
 * float tail from that field's three decimals, e.g. 12.5 mg CPA stored as
 * 12.499934062706513. A value within 0.01% of a whole microgram (three
 * decimals) snaps to it; other values are cut to at most 6 significant figures
 * when that would stay outside the snap tolerance. The change is at most 0.01% of
 * the dose, well below anything the app shows or the model can tell apart.
 */
export const cleanDoseMG = (mg: number): number => {
    if (!Number.isFinite(mg) || mg === 0) return mg;
    const snapped = nearbyMicrogramDose(mg);
    if (snapped !== undefined) return snapped;
    const trimmed = Number(mg.toPrecision(6));
    // Keep an edge case's precision if trimming would make the next import snap it further.
    return nearbyMicrogramDose(trimmed) === undefined ? trimmed : mg;
};
