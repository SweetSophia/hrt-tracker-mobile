import { App } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type {
    DoseReminderOpen,
    DoseReminderRule,
    DoseReminderStatus,
    DoseReminderText,
} from '../contracts/doseReminders';

type ScheduleSnapshot = { rules: DoseReminderRule[]; text: DoseReminderText; recordRevision: number };
type CancelPlan = { planKey: string; recordRevision: number };
type ReleaseCancellation = { planKey: string; cancellationToken: string };
type ScheduleSession = { documentToken: string };

interface NativeDoseReminders {
    openScheduleSession(): Promise<ScheduleSession>;
    getStatus(): Promise<DoseReminderStatus>;
    setEnabled(input: { enabled: boolean }): Promise<DoseReminderStatus>;
    syncSchedule(input: ScheduleSnapshot & ScheduleSession): Promise<void>;
    cancelPlan(input: CancelPlan & ScheduleSession): Promise<{ cancellationToken: string }>;
    releasePlanCancellation(input: ReleaseCancellation & ScheduleSession): Promise<void>;
    takeOpen(): Promise<{ target: DoseReminderOpen | null }>;
    acknowledgeOpen(input: { token: string }): Promise<void>;
    openSettings(input: { kind: 'exact' | 'notifications' }): Promise<void>;
    addListener(event: 'reminderOpen', listener: () => void): Promise<PluginListenerHandle>;
}

const PLUGIN = 'HrtDoseReminders';
const native = registerPlugin<NativeDoseReminders>(PLUGIN);

// All callers in this document share one native session, including calls made before its first reply.
let session: Promise<ScheduleSession> | undefined;
function scheduleSession() {
    return (session ??= native.openScheduleSession().catch(error => {
        session = undefined;
        throw error;
    }));
}

const reminders = {
    getStatus: native.getStatus,
    setEnabled: native.setEnabled,
    takeOpen: native.takeOpen,
    acknowledgeOpen: native.acknowledgeOpen,
    openSettings: native.openSettings,
    addListener: native.addListener,
    async syncSchedule(input: ScheduleSnapshot) {
        return native.syncSchedule({ ...input, ...(await scheduleSession()) });
    },
    async cancelPlan(input: CancelPlan) {
        return native.cancelPlan({ ...input, ...(await scheduleSession()) });
    },
    async releasePlanCancellation(input: ReleaseCancellation) {
        return native.releasePlanCancellation({ ...input, ...(await scheduleSession()) });
    },
};

export function getAndroidDoseReminders() {
    if (
        !Capacitor.isNativePlatform() ||
        Capacitor.getPlatform() !== 'android' ||
        !Capacitor.isPluginAvailable(PLUGIN)
    ) {
        return null;
    }
    return reminders;
}

export function onAndroidReminderResume(listener: () => void) {
    return App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) listener();
    });
}
