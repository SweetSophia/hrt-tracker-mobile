import { Capacitor } from '@capacitor/core';
import { useEffect } from 'react';
import { useRecordController } from '../contexts/RecordsContext';
import { useTranslation } from '../contexts/LanguageContext';
import { PREFERENCES_NAMESPACE, recordNamespace } from '../records/scope';
import { getBuildTarget } from '../platform/runtime';
import { publishHormoneWidget } from '../platform/capacitor';
import { NATIVE_STORAGE_PLUGIN } from '../platform/capacitor/bridge';
import { hormoneWidgetReading, hormoneWidgetSeries } from '../utils/hormoneWidget';
import type { SimulationResult } from '../domain/types';

export function useHormoneWidget(
    ready: boolean,
    asOf: number | undefined,
    estradiol: number,
    testosterone: number,
    simulation: SimulationResult | null,
    calibrationFactor: (hour: number) => number,
) {
    const { state } = useRecordController();
    const { t, lang } = useTranslation();
    useEffect(() => {
        if (
            !ready ||
            asOf === undefined ||
            state.status !== 'ready' ||
            state.scope.backend !== 'offline' ||
            state.scope.owner !== 'local' ||
            getBuildTarget() !== 'mobile' ||
            !Capacitor.isNativePlatform() ||
            Capacitor.getPlatform() !== 'android' ||
            !Capacitor.isPluginAvailable(NATIVE_STORAGE_PLUGIN)
        )
            return;
        const { mode } = state.scope;
        const reading = hormoneWidgetReading(mode, mode === 'transmasc' ? testosterone : estradiol, lang);
        if (!reading) return;
        void publishHormoneWidget({
            mode,
            hormone: t(mode === 'transmasc' ? 'label.total_t' : 'label.e2'),
            reading,
            asOf,
            series: simulation ? hormoneWidgetSeries(simulation, mode, asOf, calibrationFactor) : [],
            recordRevision: state.snapshots[recordNamespace(state.scope)].revision,
            preferencesRevision: state.snapshots[PREFERENCES_NAMESPACE].revision,
        }).catch(() => undefined); // The launcher will show a refresh prompt when the estimate expires.
    }, [ready, asOf, estradiol, testosterone, simulation, calibrationFactor, state, t, lang]);
}
