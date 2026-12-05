import type { DoseWidgetAction, WidgetMutation, WidgetResult } from '../../utils/doseWidgets';
import type { HRTMode } from '../../domain/types';

export type { DoseWidgetAction, WidgetMutation, WidgetResult };

export const DOSE_WIDGET_PLUGIN = 'HrtDoseWidgets';

/** Labels for launcher tiles and their setup screen. Medication names stay in `items`. */
export interface DoseWidgetLabels {
    log: string;
    logNext: string;
    quickLog: string;
    quickRest: string;
    logged: string;
    undo: string;
    edit: string;
    review: string;
    upcoming: string;
    skipped: string;
    open: string;
    configure: string;
    emptyHint: string;
    choose: string;
    background: string;
    themeLight: string;
    themeDark: string;
    themeGlassLight: string;
    themeGlassDark: string;
    save: string;
}

export interface DoseWidgetSnapshot {
    mode: HRTMode;
    timeZone: string;
    labels: DoseWidgetLabels;
    items: readonly unknown[];
}

export interface DoseWidgetPort {
    publish(input: { snapshot: DoseWidgetSnapshot }): Promise<void>;
    /** The only path that yields a widget event. Listener signals carry no payload. */
    takeAction(): Promise<{ action: DoseWidgetAction | null }>;
    finishAction(input: { token: string; returnToLauncher: boolean }): Promise<void>;
    listen(onSignal: () => void): Promise<() => Promise<void>>;
}

export function doseWidgetLabels(t: (key: string) => string): DoseWidgetLabels {
    return {
        log: t('doseWidget.log'),
        logNext: t('doseWidget.log_next'),
        quickLog: t('doseWidget.quick_log'),
        quickRest: t('doseWidget.quick_rest'),
        logged: t('plan.clock_logged'),
        undo: t('plan.undo'),
        edit: t('plan.edit_dose'),
        review: t('doseWidget.review'),
        upcoming: t('doseWidget.upcoming'),
        skipped: t('plan.clock_skipped'),
        open: t('doseWidget.open'),
        configure: t('doseWidget.configure'),
        emptyHint: t('doseWidget.empty_hint'),
        choose: t('doseWidget.choose'),
        background: t('doseWidget.background'),
        themeLight: t('doseWidget.theme_light'),
        themeDark: t('doseWidget.theme_dark'),
        themeGlassLight: t('doseWidget.theme_glass_light'),
        themeGlassDark: t('doseWidget.theme_glass_dark'),
        save: t('doseWidget.save'),
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Accept only the action fields. A URL or any other carrier is not an action. */
export function readDoseWidgetAction(value: unknown): DoseWidgetAction | null {
    if (typeof value === 'string' || !isRecord(value)) return null;
    const { token, key, slot, kind, eventId } = value;
    if (typeof token !== 'string' || token.length === 0) return null;
    if (typeof key !== 'string' || key.length === 0) return null;
    if (typeof slot !== 'string' || slot.length === 0) return null;
    if (kind !== 'log' && kind !== 'review' && kind !== 'undo' && kind !== 'edit') return null;
    if (eventId !== undefined && eventId !== null && (typeof eventId !== 'string' || eventId.length === 0)) return null;
    return { token, key, slot, kind, ...(typeof eventId === 'string' ? { eventId } : {}) };
}
