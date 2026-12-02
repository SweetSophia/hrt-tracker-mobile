import { App } from '@capacitor/app';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isRecord } from './bridge';
import {
    DOSE_WIDGET_PLUGIN,
    readDoseWidgetAction,
    type DoseWidgetPort,
    type DoseWidgetSnapshot,
} from '../contracts/doseWidgets';

interface NativeDoseWidgets {
    publish(input: { snapshot: DoseWidgetSnapshot }): Promise<void>;
    takeAction(): Promise<{ action: unknown }>;
    finishAction(input: { token: string; returnToLauncher: boolean }): Promise<void>;
    addListener(event: 'widgetAction', listener: () => void): Promise<PluginListenerHandle>;
}

let native: NativeDoseWidgets | undefined;
function plugin() {
    return (native ??= registerPlugin<NativeDoseWidgets>(DOSE_WIDGET_PLUGIN));
}

/** Android widget bridge. Callers must already have passed the build-target gate. */
export function androidDoseWidgetPort(): DoseWidgetPort {
    const bridge = plugin();
    return {
        publish: input => bridge.publish(input),
        async takeAction() {
            const result = await bridge.takeAction();
            if (!isRecord(result) || result.action == null) return { action: null };
            const action = readDoseWidgetAction(result.action);
            if (action) return { action };
            const token = isRecord(result.action) && typeof result.action.token === 'string' ? result.action.token : '';
            if (token) await bridge.finishAction({ token, returnToLauncher: false });
            return { action: null };
        },
        finishAction: input => bridge.finishAction(input),
        async listen(onSignal) {
            // The signal is only a wake-up. The event body is ignored so a payload cannot arrive by URL.
            const action = await bridge.addListener('widgetAction', () => onSignal());
            try {
                const resume = await App.addListener('appStateChange', ({ isActive }) => {
                    if (isActive) onSignal();
                });
                return async () => {
                    await action.remove();
                    await resume.remove();
                };
            } catch (error) {
                await action.remove();
                throw error;
            }
        },
    };
}
