import { Route } from '../types';
import type { DoseEvent, PKParams } from '../types';
import { moduleFor } from '../dispatch';
import { resolvePatchWearH } from './patch';
import { resolvePelletWearH } from './pellet';

export class PrecomputedEventModel {
    private model: (t: number) => number;
    // The swallowed part of model(t): all of it for an oral dose, the slow
    // branch of a sublingual one, none for any other route.
    private swallowedModel: (t: number) => number;

    constructor(event: DoseEvent, allEvents: DoseEvent[], params: PKParams) {
        const module = moduleFor(event.route, event.ester);
        if (!module) {
            this.model = () => 0;
            this.swallowedModel = () => 0;
            return;
        }
        const amounts = module.buildAmount(event, allEvents, params);
        this.model = amounts.amount;
        this.swallowedModel = amounts.swallowed;
    }

    amount(timeH: number): number {
        return this.model(timeH);
    }

    swallowedAmount(timeH: number): number {
        return this.swallowedModel(timeH);
    }
}

// --- Simulation Engine ---

/**
 * Estimate how many hours a dose contributes to the simulation. The cutoff
 * lets long histories skip evaluations of negligible tails.
 */
export function computeMaxLifetimeH(params: PKParams, event: DoseEvent, allEvents: DoseEvent[]): number {
    if (event.route === Route.patchApply || event.route === Route.pellet) {
        const wearH = event.route === Route.pellet ? resolvePelletWearH(event) : resolvePatchWearH(event, allEvents);
        const decayH = params.k3 > 0 ? Math.ceil(13.816 / params.k3) : 10000;
        const wearAndDecayH = wearH < Number.MAX_VALUE ? wearH + decayH : Infinity;
        if (event.route === Route.pellet || params.rateMGh > 0) return wearAndDecayH;

        // A total-dose patch has a two-stage absorption/clearance curve. Relative
        // to the amount at 1 / slowRate, its tail is bounded by x * exp(1 - x)
        // for x = slowRate * elapsedH >= 1, even when both rates coincide.
        // At x = 18 the bound is below 1e-6, also relative to the peak.
        const slowRate = Math.min(params.k1_fast, params.k3);
        const absorptionAndDecayH = slowRate > 0 ? Math.ceil(18 / slowRate) : Infinity;
        return Math.min(wearAndDecayH, absorptionAndDecayH);
    }

    // Collect all non-zero rate constants that govern exponential decay
    const rates: number[] = [];
    if (params.k1_fast > 0) rates.push(params.k1_fast);
    if (params.k1_slow > 0) rates.push(params.k1_slow);
    if (params.k2 > 0) rates.push(params.k2);
    if ((params.k2_slow ?? 0) > 0) rates.push(params.k2_slow!);
    if (params.k3 > 0) rates.push(params.k3);
    if ((params.k3_fast ?? 0) > 0) rates.push(params.k3_fast!);

    if (rates.length === 0) return Infinity;

    // The slowest exponential dominates at large tau.
    // exp(-kMin * tau) < 1e-6  =>  tau > ln(1e6) / kMin ≈ 13.816 / kMin
    const kMin = Math.min(...rates);
    return Math.ceil(13.816 / kMin);
}
