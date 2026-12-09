import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import React, { useState } from 'react';
import { Calendar, ChevronDown, Download, Plus } from '../components/icons';
import { ExtraKey, GEL_SITE_ORDER, Route, SL_TIER_ORDER, SublingualTierParams } from '../../logic';
import PageHeader, { PAGE_COLUMN, headerAction, headerActionAccent } from '../components/PageHeader';
import CustomSelect from '../components/CustomSelect';
import Doodle from '../components/Doodle';
import PlanWizard from '../components/PlanWizard';
import PlanClockFields from '../components/PlanClockFields';
import PatchReplacementSwitch from '../components/PatchReplacementSwitch';
import { SettingsListItem, settingsSection } from '../components/SettingsListItem';
import { planToCalendar } from '../utils/planCalendar';
import type { DoseEvent } from '../../logic';
import { useTranslation } from '../contexts/LanguageContext';
import { useApplicationRuntime } from '../contexts/RecordsContext';
import { useHRTMode } from '../contexts/HRTModeContext';
import { useDialog } from '../contexts/DialogContext';
import { hasDefaultDoseModel } from '../domain/dispatch';
import CustomRhythm from '../components/CustomRhythm';
import HoldMinutes from '../components/HoldMinutes';
import {
    PlanItem,
    PlanDraft,
    FREQUENCIES,
    PLAN_DRUGS,
    customSeed,
    draftSublingualExtras,
    draftToItem,
    isPresetFrequency,
    itemToDraft,
    patchPlanDraft,
} from '../utils/plan';
import { asTitle, dueLabel, fill, regimenLabel, frequencyLabel, gelSiteName } from '../utils/regimenText';
import { localPlanDay, planScheduleOn } from '../utils/planOccurrences';
import { inertWhen } from '../utils/inert';

const on = 'text-[var(--text)]';
const muted = 'text-[var(--text-muted)]';
// Fields as the choices beside them have them (CustomSelect): the shared
// field label over a line, so the paired fields read as one form.
const inputCls = 'input-base tabular-nums';
const labelCls = 'field-label';
const scheduleLabel = (
    rhythm: Pick<PlanItem, 'everyDays' | 'timesPerDay'>,
    t: (key: string) => string,
    times: string[] = [],
) => [asTitle(frequencyLabel(rhythm, t)), ...times].join(', ');

/** Amount, rhythm and, for a gel, where it goes; for a sublingual dose, how long it is held. */
const AmountFields: React.FC<{
    draft: PlanDraft;
    original: PlanItem;
    onChange: (patch: Partial<PlanDraft>) => void;
    t: (k: string) => string;
}> = ({ draft, original, onChange, t }) => {
    // A rhythm the list doesn't offer opens the typed-in fields, and so does
    // choosing "Custom interval"; choosing a preset closes them.
    const [custom, setCustom] = useState(() => !isPresetFrequency(draft.freq));
    const [announcement, setAnnouncement] = useState('');
    return (
        <>
            <span className="sr-only" role="status">
                {announcement}
            </span>
            <label className="block">
                <span className={labelCls}>
                    {draft.route === Route.patchApply ? t('field.patch_rate') : `${t('plan.dose')} (mg)`}
                </span>
                <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    value={draft.dose}
                    onChange={e => onChange({ dose: e.target.value })}
                    className={inputCls}
                    style={{ fontSize: '16px' }}
                />
            </label>
            {draft.route === Route.patchApply && (
                <div className="col-span-2">
                    <PatchReplacementSwitch
                        checked={draft.replacePreviousPatch === true}
                        onChange={next => onChange({ replacePreviousPatch: next })}
                        context="plan"
                    />
                </div>
            )}
            <CustomSelect
                label={t('plan.freq')}
                value={custom ? 'custom' : draft.freq}
                onChange={freq => {
                    if (freq === 'custom') {
                        if (!custom) onChange({ freq: customSeed(draft.freq) });
                        setCustom(true);
                        return;
                    }
                    setCustom(false);
                    setAnnouncement('');
                    onChange({ freq });
                }}
                options={[
                    ...FREQUENCIES.map(f => ({ value: f.key, label: asTitle(frequencyLabel(f, t)) })),
                    { value: 'custom', label: t('plan.freq_custom') },
                ]}
            />
            {custom && (
                <div className="col-span-2 m-appear">
                    <CustomRhythm
                        freq={draft.freq}
                        onChange={freq => onChange({ freq })}
                        announceError={setAnnouncement}
                        t={t}
                    />
                </div>
            )}
            {draft.route === Route.gel && (
                <div className="col-span-2">
                    <CustomSelect
                        label={t('field.gel_site')}
                        value={String(draft.gelSite)}
                        onChange={v => onChange({ gelSite: Number(v) })}
                        options={GEL_SITE_ORDER.map((_, i) => ({ value: String(i), label: gelSiteName(i, t) }))}
                    />
                </div>
            )}
            {draft.route === Route.sublingual && (
                <div className="col-span-2">
                    <CustomSelect
                        label={t('field.sl_absorption')}
                        value={draft.slHold === null ? String(draft.slTier) : 'own'}
                        onChange={v => {
                            setAnnouncement('');
                            onChange(
                                v === 'own'
                                    ? {
                                          slHold:
                                              draft.slHold ??
                                              SublingualTierParams[SL_TIER_ORDER[draft.slTier] ?? SL_TIER_ORDER[2]]
                                                  .hold,
                                      }
                                    : { slTier: Number(v), slHold: null },
                            );
                        }}
                        options={[
                            ...SL_TIER_ORDER.map((tier, i) => ({
                                value: String(i),
                                label: t(`sl.tier.${tier}`),
                                description: `${SublingualTierParams[tier].hold} min`,
                            })),
                            { value: 'own', label: t('plan.hold_custom'), description: t('plan.hold_custom_desc') },
                        ]}
                    />
                    {draft.slHold !== null && (
                        <div className="mt-3">
                            <HoldMinutes
                                value={draft.slHold}
                                theta={draftSublingualExtras(draft, original)[ExtraKey.sublingualTheta]}
                                onChange={slHold => onChange({ slHold })}
                                announceError={setAnnouncement}
                            />
                        </div>
                    )}
                </div>
            )}
        </>
    );
};

interface PlanProps {
    onBack: () => void;
    plan: PlanItem[];
    onSave: (item: PlanItem) => Promise<boolean>;
    onDelete: (id: string) => Promise<boolean>;
    /** The log, for the time of day each drug is usually taken at. */
    events: DoseEvent[];
    nowMs: number;
}

const Plan: React.FC<PlanProps> = ({ onBack, plan, onSave, onDelete, events, nowMs }) => {
    const { t, lang } = useTranslation();
    const { mode } = useHRTMode();
    const { showDialog } = useDialog();
    const runtime = useApplicationRuntime();
    const today = localPlanDay(nowMs);
    const nowH = nowMs / 3600000;

    // Nothing left to add once every drug of every route is in the plan.
    const canAdd = (Object.keys(PLAN_DRUGS[mode]) as Route[]).some(r =>
        (PLAN_DRUGS[mode][r] ?? []).some(e => !plan.some(i => i.route === r && i.ester === e)),
    );

    // An empty plan opens straight into the questions: there is nothing else here to look at yet.
    const [adding, setAdding] = useState(plan.length === 0);
    const [cameInEmpty, setCameInEmpty] = useState(plan.length === 0);
    const [openId, setOpenId] = useState<string | null>(null);
    const [edit, setEdit] = useState<PlanDraft | null>(null);
    useNativeBackOwner(() => setOpenId(null), !adding && plan.some(item => item.id === openId));

    const openRow = (item: PlanItem) => {
        if (openId === item.id) {
            setOpenId(null);
            return;
        }
        setOpenId(item.id);
        setEdit(itemToDraft(item));
    };
    const saveEdit = async (item: PlanItem) => {
        const next = edit && draftToItem(edit, item.id, item, nowMs);
        if (!next) return;
        if (!(await onSave(next))) return;
        setOpenId(null);
    };

    // The plan as reminders in the phone's own calendar (utils/planCalendar.ts):
    // made here, saved as a file, and opened by the calendar app.
    const saveToCalendar = () => {
        const ics = planToCalendar(plan, events, {
            title: item => regimenLabel(item, t),
            note: t('plan.calendar_note'),
        });
        void runtime.files
            .save({
                name: 'oyama-plan.ics',
                mimeType: 'text/calendar;charset=utf-8',
                bytes: new TextEncoder().encode(ics),
            })
            .then(result => {
                if (result === 'cancelled') return;
                showDialog('alert', t(result === 'saved' ? 'plan.calendar_done' : 'plan.calendar_download_requested'));
            })
            .catch(() => {
                showDialog('alert', t('export.file_failed'));
            });
    };

    // Backing out of the questions this page opened with goes back where they came from.
    const cancelAdding = () => (cameInEmpty ? onBack() : setAdding(false));

    // Adding is this page's content while it runs: the questions, under a
    // title whose back arrow backs out of them.
    if (adding) {
        return (
            <div className="relative flex flex-1 flex-col">
                <PageHeader onBack={cancelAdding} title={t('plan.add')} />
                <PlanWizard
                    plan={plan}
                    nowMs={nowMs}
                    onAdd={async item => {
                        if (!(await onSave(item))) return false;
                        setAdding(false);
                        setCameInEmpty(false);
                        return true;
                    }}
                    onCancel={cancelAdding}
                />
            </div>
        );
    }

    return (
        <div className="relative md:pb-32">
            <PageHeader
                onBack={onBack}
                title={t('plan.title')}
                actions={
                    canAdd && (
                        <button type="button" onClick={() => setAdding(true)} className={`${headerActionAccent}`}>
                            <Plus size={15} />
                            <span>{t('plan.add')}</span>
                        </button>
                    )
                }
            />

            <div className={`${PAGE_COLUMN} mt-3`}>
                {plan.length === 0 ? (
                    <p className={`text-sm ${muted}`}>{t('plan.empty')}</p>
                ) : (
                    <div className={`glass-lens px-4 py-1 ${settingsSection}`}>
                        {plan.map(item => {
                            const open = openId === item.id;
                            const latest = item.schedule?.[item.schedule.length - 1];
                            const active = planScheduleOn(item.schedule, today);
                            const pending = latest && latest.effectiveOn > today ? latest : undefined;
                            const cadence =
                                active || !pending ? scheduleLabel(active ?? item, t, active?.clockTimes) : '';
                            const site =
                                item.route === Route.gel ? gelSiteName(item.extras[ExtraKey.gelSite] ?? 0, t) : '';
                            const details = [cadence, site].filter(Boolean).join(', ');
                            return (
                                <div key={item.id}>
                                    <button
                                        type="button"
                                        onClick={() => openRow(item)}
                                        aria-expanded={open}
                                        className="w-full flex items-center gap-3.5 py-4 text-start"
                                    >
                                        <Doodle name={item.route} />
                                        <div className="flex-1 min-w-0">
                                            <p className={`text-sm font-medium ${on}`}>{regimenLabel(item, t)}</p>
                                            {details && (
                                                <p className={`text-xs mt-0.5 leading-relaxed ${muted}`}>{details}</p>
                                            )}
                                            {!hasDefaultDoseModel(item) && (
                                                <p className={`text-xs mt-0.5 leading-relaxed ${muted}`}>
                                                    {t('plan.model_excluded')}
                                                </p>
                                            )}
                                            {pending && (
                                                <p className={`text-xs mt-0.5 leading-relaxed ${muted}`}>
                                                    {fill(t('plan.clock_from'), {
                                                        day: dueLabel(
                                                            new Date(`${pending.effectiveOn}T00:00:00`).getTime() /
                                                                3600000,
                                                            lang,
                                                            false,
                                                            nowH,
                                                        ),
                                                        schedule: scheduleLabel(pending, t, pending.clockTimes),
                                                    })}
                                                </p>
                                            )}
                                        </div>
                                        <ChevronDown
                                            size={16}
                                            className={`chev ${muted} shrink-0 ${open ? 'rotate-180' : ''}`}
                                        />
                                    </button>
                                    <div className="disclosure" data-open={open} {...inertWhen(!open)}>
                                        <div className="disclosure-inner">
                                            <div className="pb-3 space-y-3">
                                                {open && edit && (
                                                    <div className="grid grid-cols-2 gap-3">
                                                        <AmountFields
                                                            draft={edit}
                                                            original={item}
                                                            onChange={patch =>
                                                                setEdit(d => (d ? patchPlanDraft(d, patch) : d))
                                                            }
                                                            t={t}
                                                        />
                                                        <div className="col-span-2">
                                                            <PlanClockFields
                                                                draft={edit}
                                                                onChange={patch =>
                                                                    setEdit(d => d && patchPlanDraft(d, patch))
                                                                }
                                                                schedule={item.schedule}
                                                                today={today}
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                                <div className="flex flex-wrap items-center justify-end gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            showDialog(
                                                                'confirm',
                                                                t('plan.delete_confirm'),
                                                                () => onDelete(item.id),
                                                                {
                                                                    danger: true,
                                                                    title: regimenLabel(item, t),
                                                                    confirmLabel: t('btn.delete'),
                                                                },
                                                            )
                                                        }
                                                        className={`${headerAction} text-[var(--danger)]`}
                                                    >
                                                        {t('btn.delete')}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={!edit || !draftToItem(edit, item.id, item, nowMs)}
                                                        onClick={() => saveEdit(item)}
                                                        className={`${headerActionAccent} disabled:opacity-40`}
                                                    >
                                                        {t('btn.save')}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {plan.length > 0 && (
                    <div className={`glass-lens px-4 py-1 ${settingsSection} mt-6`}>
                        <SettingsListItem
                            icon={Calendar}
                            title={t('plan.calendar_title')}
                            description={t('plan.calendar_desc')}
                            onClick={saveToCalendar}
                            showChevron={false}
                            trailing={<Download size={18} className={`${muted} shrink-0`} />}
                        />
                    </div>
                )}
            </div>
        </div>
    );
};

export default Plan;
