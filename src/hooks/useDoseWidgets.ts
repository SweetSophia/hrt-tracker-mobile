import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRecordController } from '../contexts/RecordsContext';
import { useTranslation } from '../contexts/LanguageContext';
import { readRecordState } from '../records/commands';
import { recordNamespace, type RecordScope } from '../records/scope';
import { planItemLabel } from '../utils/regimenText';
import { localPlanDay } from '../utils/planOccurrences';
import { quickWidgetUndo, resolveWidgetSlot, widgetItems, widgetKey, type WidgetMutation } from '../utils/doseWidgets';
import { quickLogSlot } from '../utils/quickDoseWidget';
import { doseWidgetLabels, type DoseWidgetSnapshot } from '../platform/contracts/doseWidgets';
import { getDoseWidgetPort } from '../platform/doseWidgets';
import {
    DoseWidgetScopeError,
    attachDoseWidgetEvents,
    createDoseWidgetPublisher,
} from '../platform/doseWidgetPublisher';
import {
    DoseWidgetSession,
    type DoseWidgetNotice,
    type DoseWidgetRecordResult,
    type DoseWidgetReviewModel,
    type WidgetDescription,
} from '../platform/doseWidgetSession';
import { slotNeedsReview } from '../platform/doseWidgetTime';

export interface DoseWidgetController {
    review: DoseWidgetReviewModel | null;
    notice: { id: number; kind: DoseWidgetNotice } | null;
    saving: boolean;
    record: (time: string) => DoseWidgetRecordResult;
    skip: () => void;
    close: () => void;
}

function scopeKey(scope: RecordScope) {
    return `${scope.backend}\u0000${scope.owner}\u0000${scope.mode}`;
}

export function useDoseWidgets(input: {
    isReady: () => boolean;
    isBlocked: () => boolean;
    openEdit: (eventId: string) => void;
    changeWidgetDose: (mutation: WidgetMutation) => Promise<import('../utils/doseWidgets').WidgetResult>;
    nowMs: number;
}): DoseWidgetController | null {
    const { t } = useTranslation();
    const { isReady, isBlocked, openEdit, changeWidgetDose, nowMs } = input;
    const { controller, state } = useRecordController();
    const [port] = useState(getDoseWidgetPort);
    const [review, setReview] = useState<DoseWidgetReviewModel | null>(null);
    const [notice, setNotice] = useState<DoseWidgetController['notice']>(null);
    const [saving, setSaving] = useState(false);
    const noticeId = useRef(0);
    const [publisher] = useState(() =>
        createDoseWidgetPublisher((snapshot: DoseWidgetSnapshot, scope: string) => {
            const current = controller.getState();
            if (current.status !== 'ready' || scopeKey(current.scope) !== scope) throw new DoseWidgetScopeError();
            if (!port) return Promise.resolve();
            return port.publish({ snapshot }).then(() => {
                const after = controller.getState();
                if (after.status !== 'ready' || scopeKey(after.scope) !== scope) throw new DoseWidgetScopeError();
            });
        }),
    );
    const [session] = useState(() => (port ? new DoseWidgetSession() : null));

    const showNotice = useCallback((kind: DoseWidgetNotice | null) => {
        if (!kind) {
            setNotice(null);
            return;
        }
        noticeId.current += 1;
        setNotice({ id: noticeId.current, kind });
    }, []);

    const readLive = useCallback(
        (asOf: number) => {
            const current = controller.getState();
            if (current.status !== 'ready') return null;
            const active = readRecordState(current);
            const labels = doseWidgetLabels(t);
            const revision = current.snapshots[recordNamespace(current.scope)].revision;
            return {
                snapshot: {
                    mode: current.scope.mode,
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    labels,
                    items: widgetItems(
                        current.scope.mode,
                        active.plan,
                        active.events,
                        asOf,
                        item => planItemLabel(item, active.plan, t),
                        revision,
                    ),
                } satisfies DoseWidgetSnapshot,
                scope: scopeKey(current.scope),
            };
        },
        [controller, t],
    );

    const describe = useCallback(
        (target: { key: string; slot: string }): WidgetDescription | null => {
            const current = controller.getState();
            if (current.status !== 'ready') return null;
            const active = readRecordState(current);
            const now = Date.now();
            if (target.slot.startsWith('quick:')) {
                const revision = current.snapshots[recordNamespace(current.scope)].revision;
                if (target.slot !== quickLogSlot(now, revision)) return null;
                const item = active.plan.find(candidate => widgetKey(current.scope.mode, candidate) === target.key);
                const undo = item && quickWidgetUndo(item, active.events, now);
                return item && undo
                    ? {
                          name: planItemLabel(item, active.plan, t),
                          day: localPlanDay(now),
                          scheduledTime: '',
                          needsReview: false,
                          eventId: undo.event.id,
                      }
                    : null;
            }
            const match = resolveWidgetSlot(current.scope.mode, active.plan, active.events, now, target);
            if (!match) return null;
            return {
                name: planItemLabel(match.item, active.plan, t),
                day: localPlanDay(match.row.ms),
                scheduledTime: match.row.time,
                needsReview: slotNeedsReview(match, now),
                eventId: match.row.event?.id,
            };
        },
        [controller, t],
    );

    const latest = useRef({ isBlocked, openEdit, changeWidgetDose, describe, readLive });
    useLayoutEffect(() => {
        latest.current = { isBlocked, openEdit, changeWidgetDose, describe, readLive };
    }, [isBlocked, openEdit, changeWidgetDose, describe, readLive]);

    useLayoutEffect(() => {
        if (!port || !session) return;
        const publishConfirmed = async () => {
            const publication = latest.current.readLive(Date.now());
            if (!publication) throw new DoseWidgetScopeError();
            await publisher.submit(publication.snapshot, publication.scope);
        };
        // isReady changes after onboarding and each record-scope activation, including a same-account refresh.
        session.connect({
            isReady,
            isBlocked: () => latest.current.isBlocked(),
            describe: target => latest.current.describe(target),
            mutate: mutation => latest.current.changeWidgetDose(mutation),
            publishConfirmed,
            openEdit: eventId => latest.current.openEdit(eventId),
            finish: (token, returnToLauncher) => port.finishAction({ token, returnToLauncher }),
            onReview: setReview,
            onNotice: showNotice,
            onSaving: setSaving,
        });
    }, [port, session, isReady, publisher, showNotice]);

    useEffect(() => {
        if (!port || !session) return;
        session.restart();
        const detach = attachDoseWidgetEvents(
            port,
            action => session.accept(action),
            () => session.reportUnavailable(),
        );
        return () => {
            detach();
            session.stop();
        };
    }, [port, session]);

    const labelKey = JSON.stringify(doseWidgetLabels(t));
    useEffect(() => {
        if (!session || state.status !== 'ready') return;
        const publication = readLive(Date.now());
        if (!publication) return;
        let stopped = false;
        void publisher.submit(publication.snapshot, publication.scope).catch(error => {
            if (stopped || error instanceof DoseWidgetScopeError) return;
            session.reportUnavailable();
        });
        return () => {
            stopped = true;
        };
    }, [session, publisher, state, nowMs, labelKey, readLive]);

    useEffect(() => {
        if (!notice) return;
        const id = notice.id;
        const timeout = window.setTimeout(() => {
            setNotice(current => (current?.id === id ? null : current));
        }, 6000);
        return () => window.clearTimeout(timeout);
    }, [notice]);

    const record = useCallback((time: string) => session?.record(time) ?? 'inactive', [session]);
    const skip = useCallback(() => session?.skip(), [session]);
    const close = useCallback(() => session?.close(), [session]);
    if (!port || !session) return null;
    return { review, notice, saving, record, skip, close };
}
