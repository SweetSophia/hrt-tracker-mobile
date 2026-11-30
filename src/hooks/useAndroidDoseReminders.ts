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
    partialSchedule: boolean;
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
    const [scheduleIssue, setScheduleIssue] = useState<'partial' | 'error' | null>(null);
    const [failedAcknowledgements, setFailedAcknowledgements] = useState<string[]>([]);
    const [settingsError, setSettingsError] = useState(false);
    const [pending, setPending] = useState(false);
    const latestOpen = useRef(onOpen);
    const refreshBridge = useRef<(() => void) | null>(null);
    const submitted = useRef<{ signature: string; attempt: number; resume: number; recovering: boolean } | null>(null);
    const scheduleOrder = useRef(0);
    const accepted = useRef<{ order: number; signature: string | null }>({ order: 0, signature: null });
    const resetSchedule = useCallback(() => {
        submitted.current = null;
        accepted.current = { order: ++scheduleOrder.current, signature: null };
    }, []);
    const acknowledging = useRef(new Set<string>());
    const updating = useRef(false);
    const [refresh, setRefresh] = useState(0);
    const [resume, setResume] = useState(0);
    const attempt = refresh + resync;
    const { title, body, channel } = text;
    const acknowledgeOpen = useCallback(
        (token: string) => {
            if (!port || acknowledging.current.has(token)) return;
            acknowledging.current.add(token);
            void port
                .acknowledgeOpen({ token })
                .then(
                    () =>
                        setFailedAcknowledgements(tokens =>
                            tokens.includes(token) ? tokens.filter(value => value !== token) : tokens,
                        ),
                    () => setFailedAcknowledgements(tokens => (tokens.includes(token) ? tokens : [...tokens, token])),
                )
                .finally(() => acknowledging.current.delete(token));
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
            resetSchedule();
            refreshBridge.current = null;
            for (const listener of listeners) void listener.remove();
        };
    }, [port, resetSchedule]);

    useEffect(() => {
        if (!port || !status?.enabled) {
            resetSchedule();
            return;
        }
        // Use the live wall clock when Android returns from Settings or resumes after a time change.
        const rules = scheduleDoseReminders(mode, plan, events, Date.now());
        const schedule = { rules, text: { title, body, channel } };
        const signature = JSON.stringify(schedule);
        const previous = submitted.current;
        const unchanged = previous?.signature === signature;
        if (unchanged && previous.attempt === attempt && (!previous.recovering || previous.resume === resume)) return;
        const input = { ...schedule, recordRevision };
        const submission = { signature, attempt, resume, recovering: false };
        const order = ++scheduleOrder.current;
        const rememberAccepted = (acceptedOrder: number, acceptedSignature: string | null) => {
            if (acceptedOrder > accepted.current.order) {
                accepted.current = { order: acceptedOrder, signature: acceptedSignature };
            }
        };
        submitted.current = submission;
        void port
            .syncSchedule(input)
            .then(() => {
                rememberAccepted(order, signature);
                if (submitted.current === submission) setScheduleIssue(null);
            })
            .catch(error => {
                const code = isRecord(error) ? error.code : undefined;
                if (code === 'REMINDERS_RECOVERING' || code === 'REMINDERS_INCOMPLETE')
                    rememberAccepted(order, signature);
                if (submitted.current !== submission) return;
                setScheduleIssue(code === 'REMINDERS_INCOMPLETE' ? 'partial' : 'error');
                if (code === 'REMINDERS_RECOVERING') {
                    // Android saved these rules and has a recovery wakeup. Keep the signature when resending on resume.
                    submission.recovering = true;
                    return;
                }
                // A retry of the schedule Android already accepted must keep its installed rules.
                if (accepted.current.signature === signature) return;
                submitted.current = null;
                // A failed replacement must not leave the previous plan firing indefinitely.
                const clearingOrder = ++scheduleOrder.current;
                void port
                    .syncSchedule({ ...input, rules: [] })
                    .then(() => rememberAccepted(clearingOrder, null))
                    .catch(() => {});
            });
    }, [
        port,
        status?.enabled,
        mode,
        plan,
        events,
        recordRevision,
        attempt,
        nowMs,
        title,
        body,
        channel,
        resume,
        resetSchedule,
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
                if (!next.enabled) {
                    setScheduleIssue(null);
                    setFailedAcknowledgements([]);
                }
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
        error:
            bridgeError || (status?.enabled === true && (scheduleIssue !== null || failedAcknowledgements.length > 0)),
        partialSchedule: status?.enabled === true && scheduleIssue === 'partial',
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
            failedAcknowledgements.forEach(acknowledgeOpen);
            if (bridgeError || scheduleIssue) {
                setBridgeError(false);
                refreshBridge.current?.();
                setRefresh(value => value + 1);
            }
        },
    };
}
