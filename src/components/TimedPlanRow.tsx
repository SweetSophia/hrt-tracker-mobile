import React from 'react';
import type { DoseEvent } from '../domain/types';
import { useDialog } from '../contexts/DialogContext';
import { useTranslation } from '../contexts/LanguageContext';
import { formatTime } from '../utils/helpers';
import type { PlanDosePlacement, PlanItem } from '../utils/plan';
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
    editingPlacement?: PlanDosePlacement;
    doseEditor: (description: string) => React.ReactNode;
    editDisabled: boolean;
    onEditPlanDose: (trigger: HTMLButtonElement, placement: PlanDosePlacement) => void;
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
    editingPlacement,
    doseEditor,
    editDisabled,
    onEditPlanDose,
}: TimedPlanRowProps) {
    const { t, lang } = useTranslation();
    const { showDialog } = useDialog();
    const labelId = React.useId();
    const { next, offDayDose } = agenda;
    const editingOffDay = editingPlacement?.kind === 'off-day';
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
        <section aria-labelledby={labelId} className="py-1.5" data-plan-dose-row>
            <div className="flex flex-wrap items-center gap-x-3">
                <Doodle name={item.route} size={1.75} asleep={!agenda.today.length} />
                <div className="min-w-0 flex-1">
                    <p id={labelId} className="break-words text-sm text-body">
                        {label}
                    </p>
                    {offDayDose && (
                        <button
                            type="button"
                            data-plan-dose-record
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
                            editing={editingOffDay}
                            editDisabled={editDisabled}
                            quiet
                            onEdit={trigger => {
                                const open = () => onEditPlanDose(trigger, { kind: 'off-day' });
                                if (editingOffDay) open();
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
            {editingOffDay && doseEditor(labelId)}
            {!!agenda.today.length && (
                <ul className="ms-8">
                    {agenda.today.map((row, index) => {
                        const dose = row.event ?? row.scheduledEvent;
                        const timeId = `${labelId}-${index}`;
                        const description = `${labelId} ${timeId}`;
                        const editing = editingPlacement?.kind === 'slot' && row.slot === editingPlacement.slot;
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
                            <li key={row.id} className="py-1 text-sm" data-plan-dose-row>
                                <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-2">
                                    {dose ? (
                                        <button
                                            className="tap-target min-h-8 text-start"
                                            type="button"
                                            data-plan-dose-record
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
                                                    editDisabled={editDisabled}
                                                    onEdit={trigger => {
                                                        const open = () =>
                                                            onEditPlanDose(trigger, {
                                                                kind: 'slot',
                                                                slot: row.slot,
                                                                id: row.id,
                                                            });
                                                        if (editing) open();
                                                        else
                                                            requestSlotAction(
                                                                row,
                                                                Date.now(),
                                                                open,
                                                                t('plan.edit_dose'),
                                                            );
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
                                </div>
                                {editing && doseEditor(description)}
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
