import { Capacitor } from '@capacitor/core';
import { useEffect } from 'react';
import { useRecordController } from '../contexts/RecordsContext';
import { useTranslation } from '../contexts/LanguageContext';
import { appLocale } from '../i18n/locale';
import { PREFERENCES_NAMESPACE, recordNamespace } from '../records/scope';
import { getBuildTarget } from '../platform/runtime';
import { publishHormoneWidget, setHormoneWidgetLocale } from '../platform/capacitor';
import { NATIVE_STORAGE_PLUGIN } from '../platform/capacitor/bridge';
import { CPA_MIN_NGML } from '../domain/simulation/interpolate';
import {
    hormoneWidgetLab,
    hormoneWidgetReading,
    hormoneWidgetSeries,
    type HormoneWidgetReading,
    type HormoneWidgetSource,
    type WidgetAnalyte,
} from '../utils/hormoneWidget';
import type { LabResult, SimulationResult } from '../domain/types';

export function useHormoneWidget(
    ready: boolean,
    asOf: number | undefined,
    estradiol: number,
    testosterone: number,
    cyproterone: number,
    labs: readonly LabResult[],
    simulation: SimulationResult | null,
    calibrationFactor: (hour: number) => number,
) {
    const { state } = useRecordController();
    const { lang } = useTranslation();
    const locale = appLocale() ?? lang;
    const widgetAvailable =
        getBuildTarget() === 'mobile' &&
        Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === 'android' &&
        Capacitor.isPluginAvailable(NATIVE_STORAGE_PLUGIN);
    useEffect(() => {
        if (widgetAvailable) void setHormoneWidgetLocale(locale).catch(() => undefined);
    }, [widgetAvailable, locale]);

    useEffect(() => {
        if (
            !ready ||
            state.status !== 'ready' ||
            state.scope.backend !== 'offline' ||
            state.scope.owner !== 'local' ||
            !widgetAvailable
        )
            return;
        const { mode } = state.scope;
        const publishedAt = Date.now();
        const readings: Partial<Record<HormoneWidgetSource, HormoneWidgetReading>> = {
            'estradiol-lab': hormoneWidgetLab(labs, 'estradiol', publishedAt, locale),
            'testosterone-lab': hormoneWidgetLab(labs, 'testosterone', publishedAt, locale),
        };
        if (asOf !== undefined && simulation) {
            const add = (analyte: WidgetAnalyte, value: number) => {
                const reading = hormoneWidgetReading(analyte, value, locale);
                if (reading)
                    readings[analyte] = {
                        reading,
                        asOf,
                        series: hormoneWidgetSeries(simulation, analyte, asOf, calibrationFactor),
                    };
            };
            if (mode === 'transmasc') add('testosterone', testosterone);
            else {
                add('estradiol', estradiol);
                if (cyproterone >= CPA_MIN_NGML) add('cyproterone', cyproterone);
            }
        }
        void publishHormoneWidget({
            mode,
            locale,
            modelReady: asOf !== undefined,
            publishedAt,
            readings,
            recordRevision: state.snapshots[recordNamespace(state.scope)].revision,
            preferencesRevision: state.snapshots[PREFERENCES_NAMESPACE].revision,
        }).catch(() => undefined); // The launcher will show a refresh prompt when the estimate expires.
    }, [
        ready,
        asOf,
        estradiol,
        testosterone,
        cyproterone,
        labs,
        simulation,
        calibrationFactor,
        state,
        locale,
        widgetAvailable,
    ]);
}
