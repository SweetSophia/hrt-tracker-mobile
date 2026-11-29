import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import type { DoseEvent, HRTMode } from '../domain/types';
import { getAndroidDoseReminders, onAndroidReminderResume } from '../platform/capacitor/doseReminders';
import type { DoseReminderStatus, DoseReminderTarget, DoseReminderText } from '../platform/contracts/doseReminders';
import { scheduleDoseReminders } from '../utils/doseReminders';
import type { PlanItem } from '../utils/plan';

export interface AndroidDoseReminders {
    status: DoseReminderStatus | null;
    pending: boolean;
    error: boolean;
    setEnabled(enabled: boolean): void;
    openSettings(kind: 'exact' | 'notifications'): void;
    retry(): void;
}

export function useAndroidDoseReminders(
    mode: HRTMode,
    plan: PlanItem[],
    events: DoseEvent[],
    nowMs: number,
    text: DoseReminderText,
    onOpen: (target: DoseReminderTarget) => void,
): AndroidDoseReminders | null {
    const [port] = useState(getAndroidDoseReminders);
    const [status, setStatus] = useState<DoseReminderStatus | null>(null);
    const [error, setError] = useState(false);
    const [pending, setPending] = useState(false);
    const latestOpen = useRef(onOpen);
    const submitted = useRef<string | null>(null);
    const updating = useRef(false);
    const [refresh, setRefresh] = useState(0);
    const [resume, setResume] = useState(0);
    const { title, body, channel } = text;

    useLayoutEffect(() => {
        latestOpen.current = onOpen;
    }, [onOpen]);

    useEffect(() => {
        if (!port) return;
        let stopped = false;
        const listeners: PluginListenerHandle[] = [];
        const fail = () => {
            if (!stopped) setError(true);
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
        const takeOpen = () => {
            void port
                .takeOpen()
                .then(({ target }) => {
                    if (!stopped && target) latestOpen.current(target);
                })
                .catch(fail);
        };
        const refreshStatus = () => {
            void port
                .getStatus()
                .then(next => {
                    if (!stopped && !updating.current) setStatus(next);
                })
                .catch(fail);
        };
        void listen(port.addListener('reminderOpen', takeOpen)).then(takeOpen);
        void listen(
            onAndroidReminderResume(() => {
                refreshStatus();
                takeOpen();
                setResume(value => value + 1);
            }),
        );
        refreshStatus();
        return () => {
            stopped = true;
            for (const listener of listeners) void listener.remove();
        };
    }, [port, refresh]);

    useEffect(() => {
        if (!port || !status?.enabled) {
            submitted.current = null;
            return;
        }
        // Use the live wall clock when Android returns from Settings or resumes after a time change.
        const rules = scheduleDoseReminders(mode, plan, events, Date.now());
        const input = { rules, text: { title, body, channel } };
        const signature = JSON.stringify(input);
        if (submitted.current === signature) return;
        submitted.current = signature;
        void port.syncSchedule(input).catch(() => {
            if (submitted.current !== signature) return;
            submitted.current = null;
            setError(true);
            // A failed replacement must not leave the previous plan firing indefinitely.
            void port.syncSchedule({ ...input, rules: [] }).catch(() => {});
        });
    }, [port, status?.enabled, mode, plan, events, nowMs, title, body, channel, refresh, resume]);

    if (!port) return null;
    return {
        status,
        pending,
        error,
        setEnabled(enabled) {
            if (updating.current) return;
            updating.current = true;
            setPending(true);
            setError(false);
            void port
                .setEnabled({ enabled })
                .then(setStatus)
                .catch(() => setError(true))
                .finally(() => {
                    updating.current = false;
                    setPending(false);
                });
        },
        openSettings(kind) {
            void port.openSettings({ kind }).catch(() => setError(true));
        },
        retry() {
            submitted.current = null;
            setError(false);
            setRefresh(value => value + 1);
        },
    };
}
