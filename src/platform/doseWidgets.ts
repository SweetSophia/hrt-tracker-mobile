import { Capacitor } from '@capacitor/core';
import { androidDoseWidgetPort } from './capacitor/doseWidgets';
import { DOSE_WIDGET_PLUGIN, type DoseWidgetPort } from './contracts/doseWidgets';
import { getBuildTarget } from './runtime';

/** Web and ordinary builds never construct the native bridge. */
export function getDoseWidgetPort(): DoseWidgetPort | null {
    if (
        getBuildTarget() !== 'mobile' ||
        !Capacitor.isNativePlatform() ||
        Capacitor.getPlatform() !== 'android' ||
        !Capacitor.isPluginAvailable(DOSE_WIDGET_PLUGIN)
    ) {
        return null;
    }
    return androidDoseWidgetPort();
}
