import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import type { DoseEvent, HRTMode } from '../domain/types';
import { isRecord } from '../platform/capacitor/bridge';
import { getAndroidDoseReminders, onAndroidReminderResume } from '../platform/capacitor/doseReminders';
import type { DoseReminderOpen, DoseReminderStatus, DoseReminderText } from '../platform/contracts/doseReminders';
import { scheduleDoseReminders } from '../utils/doseReminders';
import type { PlanItem } from '../utils/plan';

export interface AndroidDoseReminders {
    status: DoseReminderStatus | null;
    pending: boolean;
    error: boolean;
    settingsError: boolean;
    acknowledgeOpen(token: string): void;
    setEnabled(enabled: boolean): void;
    openSettings(kind: 'exact' | 'notifications'): void;
    retry(): void;
}

export function useAndroidDoseReminders(
    mode: HRTMode,
    plan: PlanItem[],
    events: DoseEvent[],
    recordRevision: number,
    resync: number,
    nowMs: number,
    text: DoseReminderText,
    onOpen: (target: DoseReminderOpen) => void,
): AndroidDoseReminders | null {
    const [port] = useState(getAndroidDoseReminders);
    const [status, setStatus] = useState<DoseReminderStatus | null>(null);
    const [bridgeError, setBridgeError] = useState(false);
    const [scheduleError, setScheduleError] = useState(false);
    const [settingsError, setSettingsError] = useState(false);
    const [pending, setPending] = useState(false);
    const latestOpen = useRef(onOpen);
    const refreshBridge = useRef<(() => void) | null>(null);
    const submitted = useRef<{ signature: string; resync: number } | null>(null);
    const updating = useRef(false);
    const [refresh, setRefresh] = useState(0);
    const [resume, setResume] = useState(0);
    const { title, body, channel } = text;
    const acknowledgeOpen = useCallback(
        (token: string) => {
            void port?.acknowledgeOpen({ token }).catch(() => setBridgeError(true));
        },
        [port],
    );

    useLayoutEffect(() => {
        latestOpen.current = onOpen;
    }, [onOpen]);

    useEffect(() => {
        if (!port) return;
        let stopped = false;
        let draining = false;
        let requested = false;
        const listeners: PluginListenerHandle[] = [];
        const fail = () => {
            if (!stopped) setBridgeError(true);
        };
        const listen = async (subscription: Promise<PluginListenerHandle>) => {
            try {
                const handle = await subscription;
                if (stopped) await handle.remove();
                else listeners.push(handle);
            } catch {
                fail();
            }
        };
        const takeOpen = async () => {
            requested = true;
            if (stopped || draining) return;
            draining = true;
            try {
                while (requested && !stopped) {
                    requested = false;
                    const { target } = await port.takeOpen();
                    if (target && !stopped) {
                        latestOpen.current(target);
                        requested = true;
                    }
                }
            } catch {
                fail();
            } finally {
                draining = false;
            }
        };
        const refreshStatus = () => {
            void port
                .getStatus()
                .then(next => {
                    if (!stopped && !updating.current) setStatus(next);
                })
                .catch(fail);
        };
        const refreshNative = () => {
            refreshStatus();
            void takeOpen();
        };
        refreshBridge.current = refreshNative;
        void listen(port.addListener('reminderOpen', () => void takeOpen())).then(takeOpen);
        void listen(
            onAndroidReminderResume(() => {
                refreshNative();
                if (!stopped) setResume(value => value + 1);
            }),
        );
        refreshStatus();
        return () => {
            stopped = true;
            refreshBridge.current = null;
            for (const listener of listeners) void listener.remove();
        };
    }, [port]);

    useEffect(() => {
        if (!port || !status?.enabled) {
            submitted.current = null;
            return;
        }
        // Use the live wall clock when Android returns from Settings or resumes after a time change.
        const rules = scheduleDoseReminders(mode, plan, events, Date.now());
        const schedule = { rules, text: { title, body, channel } };
        const signature = JSON.stringify(schedule);
        if (submitted.current?.signature === signature && submitted.current.resync === resync) return;
        const input = { ...schedule, recordRevision };
        const submission = { signature, resync };
        submitted.current = submission;
        void port
            .syncSchedule(input)
            .then(() => {
                if (submitted.current === submission) setScheduleError(false);
            })
            .catch(error => {
                if (submitted.current !== submission) return;
                setScheduleError(true);
                const code = isRecord(error) ? error.code : undefined;
                // Keep the accepted rules and retry a partial schedule only when its inputs change or the user asks.
                if (code === 'REMINDERS_INCOMPLETE') return;
                submitted.current = null;
                // Android already saved these rules and has a wakeup to finish scheduling.
                if (code === 'REMINDERS_RECOVERING') return;
                // A failed replacement must not leave the previous plan firing indefinitely.
                void port.syncSchedule({ ...input, rules: [] }).catch(() => {});
            });
    }, [
        port,
        status?.enabled,
        mode,
        plan,
        events,
        recordRevision,
        resync,
        nowMs,
        title,
        body,
        channel,
        refresh,
        resume,
    ]);

    useEffect(() => {
        if (status?.cleanupPending) refreshBridge.current?.();
    }, [status?.cleanupPending, nowMs]);

    if (!port) return null;
    const setEnabled = (enabled: boolean) => {
        if (updating.current) return;
        updating.current = true;
        setPending(true);
        setBridgeError(false);
        setSettingsError(false);
        void port
            .setEnabled({ enabled })
            .then(next => {
                setStatus(next);
                if (!next.enabled) setScheduleError(false);
            })
            .catch(() => setBridgeError(true))
            .finally(() => {
                updating.current = false;
                setPending(false);
            });
    };
    return {
        status,
        pending,
        error: bridgeError || (status?.enabled === true && scheduleError),
        settingsError,
        acknowledgeOpen,
        setEnabled,
        openSettings(kind) {
            setSettingsError(false);
            void port.openSettings({ kind }).catch(() => setSettingsError(true));
        },
        retry() {
            if (status?.cleanupPending) {
                setEnabled(false);
                return;
            }
            submitted.current = null;
            setBridgeError(false);
            setScheduleError(false);
            refreshBridge.current?.();
            setRefresh(value => value + 1);
        },
    };
}
