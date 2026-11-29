import { App } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type {
    DoseReminderRule,
    DoseReminderStatus,
    DoseReminderTarget,
    DoseReminderText,
} from '../contracts/doseReminders';

interface NativeDoseReminders {
    getStatus(): Promise<DoseReminderStatus>;
    setEnabled(input: { enabled: boolean }): Promise<DoseReminderStatus>;
    syncSchedule(input: { rules: DoseReminderRule[]; text: DoseReminderText }): Promise<void>;
    takeOpen(): Promise<{ target: DoseReminderTarget | null }>;
    openSettings(input: { kind: 'exact' | 'notifications' }): Promise<void>;
    addListener(event: 'reminderOpen', listener: () => void): Promise<PluginListenerHandle>;
}

const PLUGIN = 'HrtDoseReminders';
const native = registerPlugin<NativeDoseReminders>(PLUGIN);

export function getAndroidDoseReminders() {
    if (
        !Capacitor.isNativePlatform() ||
        Capacitor.getPlatform() !== 'android' ||
        !Capacitor.isPluginAvailable(PLUGIN)
    ) {
        return null;
    }
    return native;
}

export function onAndroidReminderResume(listener: () => void) {
    return App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) listener();
    });
}
