import React from 'react';
import type { DoseEvent } from '../domain/types';
import { useDialog } from '../contexts/DialogContext';
import { useTranslation } from '../contexts/LanguageContext';
import { formatTime } from '../utils/helpers';
import type { PlanItem } from '../utils/plan';
import type { PlanOccurrence, PlanOccurrenceRow, planAgenda } from '../utils/planOccurrences';
import { dueLabel, fill } from '../utils/regimenText';
import Doodle from './Doodle';
import { headerAction, loggingHeaderAction } from './PageHeader';
import { PlanDoseActions } from './PlanDoseEditor';

interface TimedPlanRowProps {
    item: PlanItem;
    label: string;
    agenda: NonNullable<ReturnType<typeof planAgenda>>;
    nowH: number;
    undoableDoseIds: string[];
    onLog: (item: PlanItem, occurrence?: PlanOccurrence) => void;
    onSkip: (item: PlanItem, occurrence: PlanOccurrence, restore: boolean) => void;
    onUndo: (eventId: string) => void;
    onEdit: (event: DoseEvent) => void;
    /** A slot string for a timed edit, or null when recording off schedule. */
    editingSlot?: string | null;
    onEditPlanDose: (trigger: HTMLButtonElement, occurrence?: PlanOccurrence) => void;
}

export default function TimedPlanRow({
    item,
    label,
    agenda,
    nowH,
    undoableDoseIds,
    onLog,
    onSkip,
    onUndo,
    onEdit,
    editingSlot,
    onEditPlanDose,
}: TimedPlanRowProps) {
    const { t, lang } = useTranslation();
    const { showDialog } = useDialog();
    const labelId = React.useId();
    const { next, offDayDose } = agenda;
    const nextDay = next ? dueLabel(next.ms / 3600000, lang, false, nowH) : '';

    const requestSlotAction = (row: PlanOccurrenceRow, nowMs: number, action: () => void, confirmLabel: string) => {
        if (row.ms <= nowMs) {
            action();
            return;
        }
        showDialog('confirm', fill(t('plan.clock_early'), { time: row.time }), action, { title: label, confirmLabel });
    };

    const requestOffDayAction = (action: () => void, confirmLabel: string) => {
        if (!next) return;
        showDialog('confirm', fill(t('plan.clock_off_day_confirm'), { day: nextDay, time: next.time }), action, {
            title: label,
            confirmLabel,
        });
    };

    return (
        <section aria-labelledby={labelId} className="py-1.5">
            <div className="flex flex-wrap items-center gap-x-3">
                <Doodle name={item.route} size={1.75} asleep={!agenda.today.length} />
                <div className="min-w-0 flex-1">
                    <p id={labelId} className="break-words text-sm text-body">
                        {label}
                    </p>
                    {offDayDose && (
                        <button
                            type="button"
                            onClick={() => onEdit(offDayDose)}
                            className="tap-target text-start text-xs text-muted"
                        >
                            {offDayDose.timeH > nowH
                                ? fill(t('plan.clock_scheduled_today'), {
                                      time: formatTime(new Date(Math.round(offDayDose.timeH * 3600000))),
                                  })
                                : t('plan.clock_logged_today')}
                            <span className="sr-only"> {t('modal.dose.edit_title')}</span>
                        </button>
                    )}
                    {!agenda.today.length && (
                        <p className="text-xs text-muted">
                            {next
                                ? fill(t('plan.clock_next'), {
                                      day: nextDay,
                                      time: next.time,
                                  })
                                : t('plan.clock_rest')}
                        </p>
                    )}
                </div>
                {!agenda.today.length && !offDayDose && next && (
                    <div className="ms-auto flex max-w-full flex-wrap items-center justify-end">
                        <PlanDoseActions
                            item={item}
                            description={labelId}
                            editing={editingSlot === null}
                            quiet
                            onEdit={trigger => {
                                const open = () => onEditPlanDose(trigger);
                                if (editingSlot === null) open();
                                else requestOffDayAction(open, t('plan.edit_dose'));
                            }}
                            onDone={() => requestOffDayAction(() => onLog(item), t('home.empty_cta'))}
                        />
                    </div>
                )}
                {offDayDose && undoableDoseIds.includes(offDayDose.id) && (
                    <button
                        type="button"
                        onClick={() => onUndo(offDayDose.id)}
                        aria-describedby={labelId}
                        className={`${headerAction} tap-target`}
                    >
                        {t('plan.undo')}
                    </button>
                )}
            </div>
            {!!agenda.today.length && (
                <ul className="ms-8">
                    {agenda.today.map((row, index) => {
                        const dose = row.event ?? row.scheduledEvent;
                        const timeId = `${labelId}-${index}`;
                        const description = `${labelId} ${timeId}`;
                        const editing = row.slot === editingSlot;
                        const status = (row.scheduledEvent || row.status !== 'pending') && (
                            <span className="block text-xs text-muted">
                                {t(row.scheduledEvent ? 'timeline.future' : `plan.clock_${row.status}`)}
                            </span>
                        );
                        const timing = (
                            <span id={timeId} className="tabular-nums">
                                {row.time}
                            </span>
                        );
                        return (
                            <li
                                key={row.id}
                                className="flex min-h-12 flex-wrap items-center justify-between gap-x-2 py-1 text-sm"
                            >
                                {dose ? (
                                    <button
                                        className="tap-target min-h-8 text-start"
                                        type="button"
                                        onClick={() => onEdit(dose)}
                                    >
                                        {timing}
                                        {status}
                                        <span className="sr-only">{t('modal.dose.edit_title')}</span>
                                    </button>
                                ) : (
                                    <span>
                                        {timing}
                                        {status}
                                    </span>
                                )}
                                <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-x-1">
                                    {row.status === 'pending' && !row.scheduledEvent && (
                                        <>
                                            <button
                                                type="button"
                                                className={`${loggingHeaderAction} hover:bg-[var(--surface-hover)] disabled:opacity-50`}
                                                aria-describedby={description}
                                                disabled={editing}
                                                onClick={() => onSkip(item, row, false)}
                                            >
                                                {t('plan.clock_skip')}
                                            </button>
                                            <PlanDoseActions
                                                item={item}
                                                description={description}
                                                editing={editing}
                                                onEdit={trigger => {
                                                    const open = () => onEditPlanDose(trigger, row);
                                                    if (editing) open();
                                                    else requestSlotAction(row, Date.now(), open, t('plan.edit_dose'));
                                                }}
                                                onDone={() =>
                                                    requestSlotAction(
                                                        row,
                                                        Date.now(),
                                                        () => onLog(item, row),
                                                        t(`plan.done.${item.route}`),
                                                    )
                                                }
                                            />
                                        </>
                                    )}
                                    {row.status === 'skipped' && (
                                        <button
                                            type="button"
                                            className={`${headerAction} tap-target`}
                                            aria-describedby={description}
                                            onClick={() => onSkip(item, row, true)}
                                        >
                                            {t('plan.clock_restore')}
                                        </button>
                                    )}
                                    {dose && undoableDoseIds.includes(dose.id) && (
                                        <button
                                            type="button"
                                            className={`${headerAction} tap-target`}
                                            aria-describedby={description}
                                            onClick={() => onUndo(dose.id)}
                                        >
                                            {t('plan.undo')}
                                        </button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
