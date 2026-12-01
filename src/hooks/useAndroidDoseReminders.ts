import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import type { DoseEvent, HRTMode } from '../domain/types';
import { isRecord } from '../platform/capacitor/bridge';
import { getAndroidDoseReminders, onAndroidReminderResume } from '../platform/capacitor/doseReminders';
import type { DoseReminderOpen, DoseReminderStatus, DoseReminderText } from '../platform/contracts/doseReminders';
import { scheduleDoseReminders } from '../utils/doseReminders';
import type { PlanItem } from '../utils/plan';
import type { ReminderScheduleSession } from './uiSession';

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
    scheduleSession: ReminderScheduleSession,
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
            submitted.current = null;
            refreshBridge.current = null;
            for (const listener of listeners) void listener.remove();
        };
    }, [port]);

    useEffect(() => {
        if (!port || !status?.enabled) {
            submitted.current = null;
            if (status?.enabled === false) scheduleSession.reset();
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
        const order = scheduleSession.nextOrder();
        submitted.current = submission;
        void port
            .syncSchedule(input)
            .then(() => {
                scheduleSession.remember(order, signature);
                if (submitted.current === submission) setScheduleIssue(null);
            })
            .catch(error => {
                const code = isRecord(error) ? error.code : undefined;
                if (code === 'REMINDERS_RECOVERING' || code === 'REMINDERS_INCOMPLETE') {
                    const partial = code === 'REMINDERS_INCOMPLETE' || scheduleSession.hasPartial(signature);
                    scheduleSession.remember(order, signature, partial);
                }
                if (submitted.current !== submission) return;
                setScheduleIssue(scheduleSession.hasPartial(signature) ? 'partial' : 'error');
                if (code === 'REMINDERS_RECOVERING') {
                    // Android saved these rules and has a recovery wakeup. Keep the signature when resending on resume.
                    submission.recovering = true;
                    return;
                }
                // A retry of the schedule Android already accepted must keep its installed rules.
                if (scheduleSession.hasAccepted(signature)) return;
                submitted.current = null;
                // A failed replacement must not leave the previous plan firing indefinitely.
                const clearingOrder = scheduleSession.nextOrder();
                void port
                    .syncSchedule({ ...input, rules: [] })
                    .then(() => scheduleSession.remember(clearingOrder, null))
                    .catch(error => {
                        if (isRecord(error) && error.code === 'REMINDERS_RECOVERING') {
                            scheduleSession.remember(clearingOrder, null);
                        }
                    });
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
        scheduleSession,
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
