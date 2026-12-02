import { Capacitor } from '@capacitor/core';
import { DOSE_WIDGET_PLUGIN } from '../../platform/contracts/doseWidgets';
import { getBuildTarget } from '../../platform/runtime';
import { helpPlatformFromRuntime, type HelpPlatform } from './catalog';

export function readHelpPlatform(): HelpPlatform {
    return helpPlatformFromRuntime({
        buildTarget: getBuildTarget(),
        nativePlatform: Capacitor.isNativePlatform(),
        os: Capacitor.getPlatform(),
        widgetPlugin: Capacitor.isPluginAvailable(DOSE_WIDGET_PLUGIN),
    });
}
