/** Floating local times projected from plan revisions. No dose or medication payloads cross this port. */
export interface DoseReminderRule {
    planKey: string;
    firstDay: number;
    /** Exclusive civil day. Null means the current revision has no end. */
    untilDay: number | null;
    intervalDays: number;
    minuteOfDay: number;
    excludedDays: number[];
}

export interface DoseReminderTarget {
    planKey: string;
    day: number;
    minuteOfDay: number;
}

/** Receipt used to acknowledge presentation of a notification in the app. */
export interface DoseReminderOpen extends DoseReminderTarget {
    token: string;
}

export interface DoseReminderStatus {
    enabled: boolean;
    cleanupPending: boolean;
    notificationsAllowed: boolean;
    exactAlarmsAllowed: boolean;
}

export interface DoseReminderText {
    title: string;
    body: string;
    channel: string;
}
