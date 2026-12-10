import React, { useMemo, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import {
    CalibrationHistoryMode,
    CalibrationMethod,
    CalibrationResult,
    DoseEvent,
    Ester,
    ExtraKey,
    LabResult,
    Route,
    SL_TIER_ORDER,
    SublingualTierParams,
    sublingualHoldFromTheta,
    PKCustomParams,
} from '../../logic';
import PageHeader, { PAGE_COLUMN, headerAction, headerActionAccent } from '../components/PageHeader';
import CustomSelect from '../components/CustomSelect';
import Switch from '../components/Switch';
import Tabs from '../components/Tabs';
import Segmented from '../components/Segmented';
import DateTimePicker from '../components/DateTimePicker';
import ForecastChart, { ChartLine } from '../components/ForecastChart';
import { useTranslation } from '../contexts/LanguageContext';
import { useHRTMode } from '../contexts/HRTModeContext';
import { useDialog } from '../contexts/DialogContext';
import { defaultModelEvents, hasDefaultDoseModel, hasDefaultHormoneDose } from '../domain/dispatch';
import { DoseTemplate } from '../hooks/useAppData';
import { Regimen, PlanSpec, Scenario, ForecastInput, adherenceOf, forecastScheduleKey } from '../utils/regimen';
import type { ForecastCompute, ForecastRequest } from '../application/forecastProjection';
import { useForecastProjection } from '../hooks/useForecastProjection';
import type { AppModelStatus } from '../hooks/appModelTypes';
import { regimenLabel, intervalLabel, dueLabel, fill } from '../utils/regimenText';
import { LOCALE_MAP } from '../utils/helpers';
import { formatRecordPercent, formatRecordSummary } from '../utils/recordDecimal';

const on = 'text-[var(--text)]';
const muted = 'text-[var(--text-muted)]';
// Fields as the selects beside them have them (CustomSelect): the label in
// body colour at medium weight, flush with the box, and the box .input-base,
// 44px and field-filled with a terracotta focus. A label of its own style
// and a 38px transparent box made the paired fields look unrelated.
const inputCls = 'input-base tabular-nums';
const labelCls = `block text-xs font-medium mb-1.5 ${on}`;
const cell = 'py-2.5 border-b-(length:--hairline) border-[var(--border)]';

/** Which drugs each route can carry, per mode: what the dose form offers, minus the antiandrogen. */
const DRUGS: Record<'transfem' | 'transmasc', Partial<Record<Route, Ester[]>>> = {
    transfem: {
        [Route.injection]: [Ester.EV, Ester.EB, Ester.EC, Ester.EN, Ester.EU],
        [Route.oral]: [Ester.EV, Ester.E2],
        [Route.sublingual]: [Ester.E2, Ester.EV],
        [Route.gel]: [Ester.E2],
        [Route.patchApply]: [Ester.E2],
    },
    transmasc: {
        [Route.injection]: [Ester.TC, Ester.TE, Ester.TU],
        [Route.gel]: [Ester.T],
        [Route.patchApply]: [Ester.T],
    },
};
const INTERVALS = [12, 24, 48, 84, 120, 168, 240, 336];
const HORIZONS = [4, 8, 12] as const;
const MAX_PLANS = 3;
const LETTERS = ['A', 'B', 'C'];
const DASHES = ['5 3', '2 3', '8 3 2 3'];

interface Draft {
    route: Route;
    ester: Ester;
    dose: string;
    intervalH: number;
    slTier: number;
    slTheta: number | null;
    wearDays: string;
    startH: number;
    replace: boolean;
}

interface PlanState extends Draft {
    id: string;
    originalStartH: number;
}

// A new editable field must take part in the shortcut's draft check.
const EDITABLE_PLAN_FIELDS = Object.keys({
    route: true,
    ester: true,
    dose: true,
    intervalH: true,
    slTier: true,
    slTheta: true,
    wearDays: true,
    startH: true,
    replace: true,
} satisfies Record<keyof Draft, true>) as (keyof Draft)[];

const hasPlanEdits = (plan: Draft, initial: Draft) => EDITABLE_PLAN_FIELDS.some(key => plan[key] !== initial[key]);

const num = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : NaN;
};

interface ForecastProps {
    onBack: () => void;
    events: DoseEvent[];
    weight: number;
    birthYear: number | null;
    labResults: LabResult[];
    calibration: CalibrationResult;
    modelStatus?: AppModelStatus;
    pkParams?: PKCustomParams | null;
    runForecast?: ForecastCompute;
    calibrationMethod: CalibrationMethod;
    calibrationHistoryMode: CalibrationHistoryMode;
    regimens: Regimen[];
    nowH: number;
    onSaveTemplate: (template: DoseTemplate) => Promise<boolean>;
}

const Forecast: React.FC<ForecastProps> = ({
    onBack,
    events,
    weight,
    birthYear,
    labResults,
    calibration,
    modelStatus = 'ready',
    pkParams = null,
    runForecast,
    calibrationMethod,
    calibrationHistoryMode,
    regimens: trackedRegimens,
    nowH,
    onSaveTemplate,
}) => {
    const { t, lang } = useTranslation();
    const { mode, isTransmasc } = useHRTMode();
    const { showDialog } = useDialog();
    const target = isTransmasc ? { low: 300, high: 1000 } : { low: 100, high: 200 };
    const unit = isTransmasc ? 'ng/dL' : 'pg/mL';
    const regimens = useMemo(() => trackedRegimens.filter(hasDefaultDoseModel), [trackedRegimens]);

    const currentRegimens = useMemo(
        () =>
            regimens
                .filter(r => hasDefaultHormoneDose(r, isTransmasc ? 'T' : 'E2'))
                .sort((a, b) => b.intervalH - a.intervalH),
        [regimens, isTransmasc],
    );
    const main = currentRegimens[0];
    const editableRegimen = currentRegimens.find(r => DRUGS[mode][r.route]?.includes(r.ester));

    // Seed the editor from a regimen its controls can represent.
    const initialDraft = (): Draft => {
        const rate = editableRegimen?.extras[ExtraKey.releaseRateUGPerDay];
        const wearH = editableRegimen?.extras[ExtraKey.patchWearH];
        return {
            route: editableRegimen?.route ?? Route.injection,
            ester: editableRegimen?.ester ?? (isTransmasc ? Ester.TC : Ester.EV),
            dose: editableRegimen
                ? String(
                      editableRegimen.route === Route.patchApply && rate
                          ? rate
                          : Number(editableRegimen.doseMG.toFixed(3)),
                  )
                : isTransmasc
                  ? '50'
                  : '5',
            intervalH: editableRegimen?.intervalH ?? 168,
            slTier: editableRegimen?.extras[ExtraKey.sublingualTier] ?? 2,
            slTheta: editableRegimen?.extras[ExtraKey.sublingualTheta] ?? null,
            wearDays: wearH ? String(Number((wearH / 24).toFixed(2))) : '',
            startH: editableRegimen ? Math.max(editableRegimen.nextH, nowH) : nowH,
            replace: true,
        };
    };
    const [initialPlan] = useState(initialDraft);
    const [plans, setPlans] = useState<PlanState[]>(() => [
        { ...initialPlan, id: uuidv4(), originalStartH: initialPlan.startH },
    ]);
    const [activeId, setActiveId] = useState(() => plans[0].id);
    const [horizonWeeks, setHorizonWeeks] = useState<number>(HORIZONS[1]);
    const [pickingStart, setPickingStart] = useState(false);
    useLauncherShortcutBlocker(
        pickingStart || plans.length > 1 || hasPlanEdits(plans[0], initialPlan) || horizonWeeks !== HORIZONS[1],
    );
    const active = plans.find(p => p.id === activeId) ?? plans[0];
    const update = (patch: Partial<Draft>) =>
        setPlans(ps => ps.map(p => (p.id === active.id ? { ...p, ...patch } : p)));

    const confirmStart = (date: Date) => {
        const selectedMs = date.getTime();
        const selectedMinute = Math.floor(selectedMs / 60_000);
        // The picker edits minutes. Keep the exact stored time when that minute is confirmed again or restored.
        const storedStart = [active.startH, active.originalStartH].find(
            startH => Math.floor((startH * 3_600_000) / 60_000) === selectedMinute,
        );
        update({ startH: storedStart ?? Math.max(nowH, selectedMs / 3_600_000) });
        setPickingStart(false);
    };

    const drugsFor = (r: Route) => DRUGS[mode][r] ?? [];
    const pickRoute = (r: Route) => {
        const patch: Partial<Draft> = { route: r };
        if (!drugsFor(r).includes(active.ester)) patch.ester = drugsFor(r)[0];
        if (r === Route.patchApply) {
            patch.intervalH = 84;
            patch.dose = '100';
            patch.wearDays = '3.5';
        }
        update(patch);
    };

    const toSpec = (d: Draft): PlanSpec | null => {
        const dose = num(d.dose);
        if (!(dose > 0)) return null;
        const wear = num(d.wearDays);
        const extras: PlanSpec['extras'] =
            d.route === Route.patchApply
                ? { [ExtraKey.releaseRateUGPerDay]: dose, [ExtraKey.patchWearH]: wear > 0 ? wear * 24 : d.intervalH }
                : d.route === Route.sublingual
                  ? d.slTheta !== null
                      ? { [ExtraKey.sublingualTheta]: d.slTheta }
                      : { [ExtraKey.sublingualTier]: d.slTier }
                  : d.route === Route.gel
                    ? { [ExtraKey.gelSite]: 0 }
                    : {};
        return {
            route: d.route,
            ester: d.ester,
            doseMG: d.route === Route.patchApply ? 0 : dose,
            extras,
            intervalH: d.intervalH,
            startH: d.startH,
            replace: d.replace,
        };
    };

    const modelReady = modelStatus === 'ready';
    const horizonH = horizonWeeks * 7 * 24;
    const input: ForecastInput = useMemo(
        () => ({
            events: defaultModelEvents(events),
            weight,
            birthYear,
            labResults,
            calibrationMethod,
            calibrationHistoryMode,
            isTransmasc,
            nowH,
            horizonH,
            target,
            fitErrPct: labResults.length ? calibration.fitErrPct : null,
        }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [
            events,
            weight,
            birthYear,
            labResults,
            calibrationMethod,
            calibrationHistoryMode,
            isTransmasc,
            nowH,
            horizonH,
            calibration.fitErrPct,
        ],
    );

    const specsKey = JSON.stringify(plans.map(p => ({ id: p.id, spec: toSpec(p) })));
    const specs = useMemo<ForecastRequest['plans']>(() => JSON.parse(specsKey), [specsKey]);
    const inputsKey = useMemo(
        () =>
            JSON.stringify([
                { ...input, nowH: undefined },
                pkParams,
                specs,
                forecastScheduleKey(
                    input,
                    regimens,
                    specs.map(plan => plan.spec),
                ),
            ]),
        [input, pkParams, specs, regimens],
    );
    const samplingHour = Math.floor(nowH);
    // Capture the exact clock when the schedule, sampling hour or model inputs change.
    const request = useMemo<ForecastRequest>(
        () => ({ input, regimens, pkParams, plans: specs }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [inputsKey, samplingHour],
    );
    const { current, results, forecastNowH, busy, failed, retry } = useForecastProjection(
        request,
        inputsKey,
        modelStatus,
        runForecast,
    );

    const addPlan = () => {
        if (plans.length >= MAX_PLANS) return;
        const d = { ...active, id: uuidv4(), originalStartH: active.startH };
        setPlans(ps => [...ps, d]);
        setActiveId(d.id);
    };
    const removePlan = () => {
        if (plans.length <= 1) return;
        const rest = plans.filter(p => p.id !== active.id);
        setPlans(rest);
        setActiveId(rest[0].id);
    };
    const saveTemplate = async () => {
        const spec = toSpec(active);
        if (!spec) return;
        const saved = await onSaveTemplate({
            id: uuidv4(),
            name: `${regimenLabel(spec, t)}\n${intervalLabel(spec.intervalH, t)}`,
            route: spec.route,
            ester: spec.ester,
            doseMG: spec.doseMG,
            extras: spec.extras,
            createdAt: Date.now(),
        });
        if (saved) showDialog('alert', t('template.saved'));
    };

    const habits = main ? adherenceOf(main, events) : { missRate: 0, jitterSdH: 0 };
    const locale = LOCALE_MAP[lang];
    const jitter =
        habits.jitterSdH < 1
            ? `${Math.round(habits.jitterSdH * 60)} min`
            : `${formatRecordSummary(habits.jitterSdH.toFixed(1), locale)} h`;
    const halfLife = calibration.halfLifeDeltaPct;
    const halfLifeText =
        Math.abs(halfLife) >= 1
            ? ` (t½ ${halfLife > 0 ? '+' : ''}${formatRecordPercent(halfLife.toFixed(0), locale)})`
            : '';
    const calText = `×${formatRecordSummary(calibration.scale.toFixed(2), locale)}${halfLifeText}`;
    const miss = formatRecordPercent(Math.round(habits.missRate * 100), locale);
    const hasCal = modelReady && !isTransmasc && labResults.length > 0 && calibration.fitErrPct !== null;
    const runs = (results[active.id] ?? current)?.runs ?? 48;
    const methodText = hasCal
        ? fill(t('forecast.method'), {
              cal: calText,
              miss,
              jitter,
              err: formatRecordPercent(calibration.fitErrPct!.toFixed(0), locale),
              runs,
          })
        : fill(t('forecast.method_nocal'), { miss, jitter, runs });

    const planName = (i: number) => fill(t('forecast.plan_n'), { n: LETTERS[i] });
    const lines: ChartLine[] = [
        {
            key: 'current',
            label: t('forecast.legend.current'),
            series: current?.series ?? null,
            dash: '4 3',
            tone: 'second',
        },
        ...plans.map((p, i) => ({
            key: p.id,
            label: planName(i),
            series: results[p.id]?.series ?? null,
            dash: DASHES[i],
            tone: 'primary' as const,
        })),
    ];

    const steadyText = (sc: Scenario | null) => {
        if (!sc) return '';
        if (sc.steadyAfterH === null) return fill(t('forecast.steady_beyond'), { n: horizonWeeks });
        const atH = sc.steadyFromH + sc.steadyAfterH;
        if (atH <= forecastNowH) return t('forecast.steady_now');
        return fill(t('forecast.steady_week'), { n: Math.max(1, Math.ceil((atH - forecastNowH) / 168)) });
    };
    const statCell = (sc: Scenario | null, key: 'trough' | 'peak' | 'average' | 'inRange') => {
        if (!sc) return <span className={`${cell} ${muted}`}>…</span>;
        if (key === 'inRange') {
            return (
                <span className={`${cell} tabular-nums ${on}`}>
                    {sc.stats.inRange === null ? '—' : formatRecordPercent(Math.round(sc.stats.inRange * 100), locale)}
                </span>
            );
        }
        const r = sc.range?.[key];
        return (
            <span className={`${cell} tabular-nums`}>
                <span className={on}>{Math.round(sc.stats[key])}</span>
                {/* With no history to measure habits from, every run is the same and the range is a point: say nothing. */}
                {r && Math.round(r[0]) !== Math.round(r[1]) && (
                    <span className={`block text-xs ${muted}`}>
                        {Math.round(r[0])}–{Math.round(r[1])}
                    </span>
                )}
            </span>
        );
    };
    const statRow = (name: string, sub: string, sc: Scenario | null, isPlan: boolean) => (
        <React.Fragment key={name}>
            <span className={`col-span-4 pt-3 pb-1 text-sm ${isPlan ? on : muted}`}>
                <span className="block">{name}</span>
                {sub && <span className={`block text-xs ${muted}`}>{sub}</span>}
            </span>
            {statCell(sc, 'trough')}
            {statCell(sc, 'peak')}
            {statCell(sc, 'average')}
            {statCell(sc, 'inRange')}
        </React.Fragment>
    );

    const intervalOptions = Array.from(
        new Set([...INTERVALS, ...(editableRegimen ? [editableRegimen.intervalH] : []), active.intervalH]),
    ).sort((a, b) => a - b);
    const tierOptions = SL_TIER_ORDER.map((tierKey, index) => ({
        value: String(index),
        label: t(`sl.tier.${tierKey}`),
        description: `${SublingualTierParams[tierKey].hold} min`,
    }));
    const activeIndex = plans.findIndex(p => p.id === active.id);
    const planTabs = plans.map((p, i) => ({ id: p.id, label: planName(i) }));

    return (
        <div className="relative md:pb-32">
            <PageHeader onBack={onBack} title={t('forecast.title')} />
            <div className={`${PAGE_COLUMN} mt-3 space-y-5`}>
                <section className="glass-lens px-4 py-3.5">
                    <p className={`text-xs font-semibold mb-1.5 ${muted}`}>{t('forecast.current')}</p>
                    {main ? (
                        <p className={`text-sm ${on}`}>
                            <span className="block font-medium">{regimenLabel(main, t)}</span>
                            <span className={`block text-xs ${muted}`}>{intervalLabel(main.intervalH, t)}</span>
                        </p>
                    ) : (
                        <p className={`text-sm ${muted}`}>{t('forecast.none')}</p>
                    )}
                    {(regimens.length < trackedRegimens.length || input.events.length < events.length) && (
                        <p className="field-hint mt-2">{t('chart.excluded_doses')}</p>
                    )}
                </section>

                <section className="glass-lens p-4 sm:p-5 space-y-4">
                    <div className="flex items-end justify-between gap-4">
                        <Tabs tabs={planTabs} value={active.id} onChange={setActiveId} className="flex-1 min-w-0" />
                        {plans.length < MAX_PLANS && (
                            <button
                                type="button"
                                onClick={addPlan}
                                className="pb-2 text-sm font-medium text-[var(--accent-ink)] shrink-0"
                            >
                                {t('forecast.add_plan')}
                            </button>
                        )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <CustomSelect
                            label={t('forecast.route')}
                            value={active.route}
                            onChange={v => pickRoute(v as Route)}
                            options={(Object.keys(DRUGS[mode]) as Route[]).map(r => ({
                                value: r,
                                label: t(`regimen.route.${r}`),
                            }))}
                        />
                        <CustomSelect
                            label={t('forecast.drug')}
                            value={active.ester}
                            onChange={v => update({ ester: v as Ester })}
                            options={drugsFor(active.route).map(e => ({ value: e, label: t(`ester.${e}`) }))}
                        />
                        <label className="block">
                            <span className={labelCls}>
                                {t('forecast.dose')} (
                                {active.route === Route.patchApply ? `µg${t('regimen.per_day')}` : 'mg'})
                            </span>
                            <input
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="any"
                                value={active.dose}
                                onChange={e => update({ dose: e.target.value })}
                                className={inputCls}
                                style={{ fontSize: '16px' }}
                            />
                        </label>
                        <CustomSelect
                            label={t('forecast.interval')}
                            value={String(active.intervalH)}
                            onChange={v => update({ intervalH: Number(v) })}
                            options={intervalOptions.map(h => ({ value: String(h), label: intervalLabel(h, t) }))}
                        />
                        {active.route === Route.sublingual && (
                            <CustomSelect
                                label={t('field.sl_absorption')}
                                value={active.slTheta === null ? String(active.slTier) : 'own'}
                                onChange={v => {
                                    if (v !== 'own') update({ slTier: Number(v), slTheta: null });
                                }}
                                options={
                                    active.slTheta === null
                                        ? tierOptions
                                        : [
                                              ...tierOptions,
                                              {
                                                  value: 'own',
                                                  label: t('plan.hold_custom'),
                                                  description: `${formatRecordSummary(Math.round(sublingualHoldFromTheta(active.slTheta)), LOCALE_MAP[lang])} min`,
                                              },
                                          ]
                                }
                            />
                        )}
                        {active.route === Route.patchApply && (
                            <label className="block">
                                <span className={labelCls}>{t('field.patch_wear')}</span>
                                <input
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    step="any"
                                    value={active.wearDays}
                                    onChange={e => update({ wearDays: e.target.value })}
                                    className={inputCls}
                                    style={{ fontSize: '16px' }}
                                />
                            </label>
                        )}
                        <label className="block">
                            <span className={labelCls}>{t('forecast.start')}</span>
                            <button
                                type="button"
                                onClick={() => setPickingStart(true)}
                                className={`${inputCls} text-start`}
                                style={{ fontSize: '16px' }}
                            >
                                {dueLabel(active.startH, lang, true, nowH)}
                            </button>
                        </label>
                    </div>
                    {main && (
                        <div className="flex items-center justify-between gap-4">
                            <div>
                                <p className={`text-sm ${on}`}>{t('forecast.replace')}</p>
                                <p className={`text-xs mt-0.5 ${muted}`}>{t('forecast.replace_desc')}</p>
                            </div>
                            <Switch
                                checked={active.replace}
                                onChange={v => update({ replace: v })}
                                label={t('forecast.replace')}
                            />
                        </div>
                    )}
                    <div className="flex items-center justify-end gap-1 -mr-2">
                        {plans.length > 1 && (
                            <button
                                type="button"
                                onClick={removePlan}
                                className={`${headerAction} text-[var(--danger)]`}
                            >
                                {t('forecast.remove_plan')}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={saveTemplate}
                            disabled={!toSpec(active)}
                            className={`${headerActionAccent} disabled:opacity-40`}
                        >
                            {t('forecast.save_template')}
                        </button>
                    </div>
                </section>

                <section aria-busy={busy} className="glass-lens p-4 sm:p-5">
                    <div className="mb-3 flex items-center justify-end">
                        <Segmented
                            options={HORIZONS.map(w => ({ id: String(w), label: fill(t('forecast.weeks'), { n: w }) }))}
                            value={String(horizonWeeks)}
                            onChange={v => setHorizonWeeks(Number(v))}
                        />
                    </div>
                    <ForecastChart
                        history={current?.series ?? null}
                        lines={lines}
                        band={results[active.id]?.band ?? null}
                        bandLabel={`${planName(activeIndex)} ${t('forecast.legend.band')}`}
                        nowH={forecastNowH}
                        horizonH={horizonH}
                        target={target}
                        unit={unit}
                        lang={lang}
                        labels={{
                            history: t('forecast.legend.history'),
                            target: t('chart.target'),
                            swing: t('forecast.legend.swing'),
                        }}
                    />
                    <p className={`mt-1 h-4 text-xs ${muted} transition-opacity ${busy ? 'opacity-100' : 'opacity-0'}`}>
                        {t('forecast.computing')}
                    </p>
                </section>

                <section className="glass-lens p-4 sm:p-5">
                    <p className={`text-xs font-semibold ${muted}`}>
                        <span className="block">{fill(t('forecast.steady_header'), { n: horizonWeeks })}</span>
                        <span className="block font-normal">{unit}</span>
                    </p>
                    <div className="grid grid-cols-4 gap-x-3 text-sm">
                        <span className={`${cell} text-xs ${muted}`}>{t('forecast.trough')}</span>
                        <span className={`${cell} text-xs ${muted}`}>{t('forecast.peak')}</span>
                        <span className={`${cell} text-xs ${muted}`}>{t('forecast.average')}</span>
                        <span className={`${cell} text-xs ${muted}`}>{t('forecast.in_range')}</span>
                        {statRow(t('forecast.legend.current'), main ? steadyText(current) : '', current, false)}
                        {plans.map((p, i) =>
                            statRow(planName(i), steadyText(results[p.id] ?? null), results[p.id] ?? null, true),
                        )}
                    </div>
                    {plans.some(p => (results[p.id]?.stats.trough ?? Infinity) < target.low) && (
                        <p className="mt-3 text-sm text-[var(--warning)]">
                            {fill(t('forecast.below'), { low: `${target.low} ${unit}` })}
                        </p>
                    )}
                    {failed && (
                        <div role="alert" className="mt-4 text-sm text-[var(--danger)]">
                            <p>{t('model.error')}</p>
                            <button type="button" className="btn-secondary mt-3" onClick={retry}>
                                {t('model.retry')}
                            </button>
                        </div>
                    )}
                    {modelReady && <p className={`mt-4 text-xs leading-relaxed ${muted}`}>{methodText}</p>}
                </section>
            </div>

            <DateTimePicker
                isOpen={pickingStart}
                onClose={() => setPickingStart(false)}
                onConfirm={confirmStart}
                initialDate={new Date(active.startH * 3600000)}
                mode="datetime"
                title={t('forecast.start')}
            />
        </div>
    );
};

export default Forecast;
