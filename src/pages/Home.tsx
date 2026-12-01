import React from 'react';
import { createPortal } from 'react-dom';
import { Info, Share, ChevronRight } from '../components/icons';
import {
    DoseEvent,
    Ester,
    SimulationResult,
    LabResult,
    getDoseAdvisory,
    getHormoneLevelAdvisory,
    isT_LabUnit,
    CPA_MIN_NGML,
} from '../../logic';
import ResultChart from '../components/ResultChart';
import { ModelBoundary } from '../components/ModelBoundary';
import type { AppModelStatus } from '../hooks/appModelTypes';

import DoseHeatmap from '../components/DoseHeatmap';
import DoseAdvisoryNotice from '../components/DoseAdvisory';
import RollingNumber from '../components/RollingNumber';
import LevelRail from '../components/LevelRail';
import PixelCat from '../components/PixelCat';
import DoseDoodle from '../components/DoseDoodle';
import CommunityVotePrompt from '../components/CommunityVotePrompt';
import { getCapabilities } from '../platform/runtime';
import Doodle from '../components/Doodle';
import TimedPlanRow from '../components/TimedPlanRow';
import PlanDoseEditor, { PlanDoseActions } from '../components/PlanDoseEditor';
import Tick from '../components/Tick';
import { useHRTMode } from '../contexts/HRTModeContext';
import { usePixelCats } from '../contexts/PixelCatContext';
import { useDialog } from '../contexts/DialogContext';
import { AppTheme } from '../constants';
import { useTranslation } from '../contexts/LanguageContext';
import { getShareCopy } from '../i18n/share';
import { Regimen, Supply, supplyStatus } from '../utils/regimen';
import {
    canEditPlanDose,
    matchesPlanDoseTarget,
    planDoseTarget,
    untimedPlanProgress,
    type PlanDoseAdjustment,
    type PlanDosePlacement,
    type PlanItem,
} from '../utils/plan';
import { localPlanDay, planAgenda, planScheduleOn, type PlanOccurrence } from '../utils/planOccurrences';
import { planItemLabel, supplyLabel, dueLabel, fill, fillNodes } from '../utils/regimenText';
import { headerAction, headerActionAccent, loggingHeaderAction } from '../components/PageHeader';

const EMPTY_MODEL_SNAPSHOT = Object.freeze({});

interface HomeProps {
    t: (key: string) => string;
    currentLevel: number;
    currentCPA: number;
    currentT: number;
    currentStatus: { label: string; color: string; bg: string; border: string } | null;
    events: DoseEvent[];
    simulation: SimulationResult | null;
    /** The same model with the regimens' next doses added: what the chart draws, dashed, after "now". */
    simulationAhead: SimulationResult | null;
    /** Whether the chart carries on past "now" at all (Settings, off by default). */
    showPrediction: boolean;
    labResults: LabResult[];
    onEditEvent: (e: DoseEvent) => void;
    calibrationFn: (timeH: number) => number;
    /** Clock covered by the exact mobile calibration table. */
    modelNowMs?: number;
    modelStatus?: AppModelStatus;
    modelSnapshot?: object;
    theme: AppTheme;
    onNavigateToHistory: () => void;
    onNavigateToLab: () => void;
    onNavigateToShare: () => void;
    authToken: string | null;
    onAuthRequired: () => void;
    regimens: Regimen[];
    supplies: Supply[];
    nowH: number;
    onNavigateToForecast: () => void;
    supplyLeadDays: number;
    /** The medication plan; each item gets a line saying where today stands, and a button that logs its dose. */
    plan: PlanItem[];
    onLogPlanItem: (item: PlanItem, occurrence?: PlanOccurrence) => void;
    onSavePlanDose: (item: PlanItem, adjustment: PlanDoseAdjustment) => Promise<boolean>;
    onSkipPlanOccurrence: (item: PlanItem, occurrence: PlanOccurrence, restore: boolean) => void;
    /** Doses logged from Overview that can still be undone here. */
    undoableDoseIds: string[];
    onUndoPlanLog: (eventId: string) => void;
    onNavigateToPlan: () => void;
    /** Where a running-low line leads: the stock it is about, to recount or restock. */
    onNavigateToSupplies: () => void;
    /** Bottom-of-page community vote nudge; opens the vote page or sign-in. */
    onNavigateToCommunityVote: () => void;
    onCommunityVoteSignIn: () => void;
}

const Home: React.FC<HomeProps> = ({
    t,
    currentLevel,
    currentCPA,
    currentT,
    currentStatus,
    events,
    simulation,
    simulationAhead,
    showPrediction,
    labResults,
    onEditEvent,
    calibrationFn,
    modelNowMs,
    modelStatus = 'ready',
    modelSnapshot = EMPTY_MODEL_SNAPSHOT,
    theme,
    onNavigateToHistory,
    onNavigateToLab,
    onNavigateToShare,
    authToken,
    onAuthRequired,
    regimens,
    supplies,
    nowH,
    onNavigateToForecast,
    supplyLeadDays,
    plan,
    onLogPlanItem,
    onSavePlanDose,
    onSkipPlanOccurrence,
    undoableDoseIds,
    onUndoPlanLog,
    onNavigateToPlan,
    onNavigateToSupplies,
    onNavigateToCommunityVote,
    onCommunityVoteSignIn,
}) => {
    const isMono = theme === 'mono';
    const [isEstimateInfoOpen, setIsEstimateInfoOpen] = React.useState(false);
    const { isTransmasc } = useHRTMode();
    const { showCats } = usePixelCats();
    const { lang } = useTranslation();
    const { showDialog } = useDialog();
    const shareCopy = getShareCopy(lang);
    // Ties each plan row's buttons to the drug they log (aria-describedby).
    const rowIdBase = React.useId();
    const [doseToEdit, setDoseToEdit] = React.useState<{
        item: PlanItem;
        placement: PlanDosePlacement;
        trigger: HTMLButtonElement;
    }>();
    const [doseSaveStatus, setDoseSaveStatus] = React.useState<'saving' | 'failed'>();
    const savingDose = doseSaveStatus === 'saving';
    // The owner guards the whole selection, including Edit triggers outside the form.
    const doseWritePending = React.useRef(false);
    const focusAfterSave = React.useRef<{ trigger: HTMLButtonElement; row: Element | null } | null>(null);
    const exactMs = plan.length ? Date.now() : 0;
    const currentItem = doseToEdit && plan.find(item => item.id === doseToEdit.item.id);
    const activeDoseEdit =
        doseToEdit &&
        currentItem &&
        matchesPlanDoseTarget(currentItem, planDoseTarget(doseToEdit.item)) &&
        canEditPlanDose(currentItem, events, exactMs, doseToEdit.placement)
            ? doseToEdit
            : undefined;
    if (doseToEdit && !activeDoseEdit && !savingDose) setDoseToEdit(undefined);

    React.useLayoutEffect(() => {
        const next = focusAfterSave.current;
        if (doseToEdit || !next) return;
        focusAfterSave.current = null;
        const focused = document.activeElement;
        if (focused && focused !== document.body && focused !== document.documentElement && focused.isConnected) return;
        const target = next.trigger.isConnected
            ? next.trigger
            : next.row?.querySelector<HTMLButtonElement>('[data-plan-dose-record]');
        target?.focus({ preventScroll: true });
    }, [doseToEdit]);

    const editPlanDose = (item: PlanItem, trigger: HTMLButtonElement, placement: PlanDosePlacement) => {
        // A confirmation can still be open after Skip has removed its trigger.
        if (doseWritePending.current || !trigger.isConnected) return;
        setDoseSaveStatus(undefined);
        setDoseToEdit(current => (current?.trigger === trigger ? undefined : { item, placement, trigger }));
    };
    const cancelDoseEdit = () => {
        if (doseWritePending.current || !activeDoseEdit) return;
        activeDoseEdit.trigger.focus({ preventScroll: true });
        setDoseToEdit(undefined);
    };
    const saveDoseEdit = async (amount: number) => {
        if (doseWritePending.current || !activeDoseEdit) return;
        const { item, placement, trigger } = activeDoseEdit;
        const row = trigger.closest('[data-plan-dose-row]');
        doseWritePending.current = true;
        setDoseSaveStatus('saving');
        try {
            if (await onSavePlanDose(item, { ...planDoseTarget(item), placement, amount })) {
                focusAfterSave.current = { trigger, row };
                setDoseToEdit(undefined);
                setDoseSaveStatus(undefined);
            } else setDoseSaveStatus('failed');
        } catch {
            setDoseSaveStatus('failed');
        } finally {
            doseWritePending.current = false;
        }
    };
    const doseEditor = (description: string) =>
        activeDoseEdit && (
            <PlanDoseEditor
                item={activeDoseEdit.item}
                description={description}
                saving={savingDose}
                saveFailed={doseSaveStatus === 'failed'}
                onSave={amount => void saveDoseEdit(amount)}
                onCancel={cancelDoseEdit}
            />
        );

    // Warn on how much medication was actually logged (a hard fact).
    const doseAdvisory = React.useMemo(() => getDoseAdvisory(events), [events]);

    // A supply nothing current uses never runs low.
    const lowSupplies = React.useMemo(
        () =>
            supplies
                .map(s => supplyStatus(s, events, regimens, nowH))
                .filter(
                    st =>
                        st.dailyUse !== null &&
                        (st.remaining <= 0 || (st.runOutH !== null && st.runOutH - nowH < supplyLeadDays * 24)),
                ),
        [supplies, events, regimens, nowH, supplyLeadDays],
    );
    const hormoneAdvisory = React.useMemo(() => getHormoneLevelAdvisory(labResults), [labResults]);
    const hasLabForMode = labResults.some(l => (isTransmasc ? isT_LabUnit(l.unit) : !isT_LabUnit(l.unit)));
    // With no lab yet to anchor the estimate, the way to add one sits by the
    // reading it would correct.
    const showCalibrate = events.length > 0 && !hasLabForMode;

    // What the header holds. With nothing logged there is no estimate to read,
    // and a "--" under "Current estimated level" only said again what the empty
    // state below says better; the plan rows still show, since tapping one is
    // the quickest way to log that first dose.
    const hasReading = events.length > 0;
    const hasAdvisory = !!doseAdvisory || !!hormoneAdvisory;

    const showPlanBlock = hasReading || plan.length > 0 || lowSupplies.length > 0;
    const showHeader = hasAdvisory || showPlanBlock;

    // A cat turns up for each kind of record that's been logged: the donut for
    // doses, the loaf for labs. Sits in the gap between the two readings, so it
    // has to be rendered inside whichever mode branch is active.
    // Sits inline right after the reading so it costs a bit of the number's own
    // line rather than a block of its own. On a narrow screen two cats and two
    // long readings don't fit across; the line wraps and the cats drop under the
    // number rather than shoving the second reading off the edge.
    const cats =
        showCats && (events.length > 0 || labResults.length > 0) ? (
            <span className="flex shrink-0 items-end gap-1 self-end pb-1">
                {events.length > 0 && <PixelCat pose="donut" size={32} />}
                {labResults.length > 0 && <PixelCat pose="loaf" size={32} />}
            </span>
        ) : null;

    const on = 'text-[var(--text)]';
    const muted = 'text-[var(--text-muted)]';
    const dim = 'text-[var(--text-disabled)]';

    // A reading's number and unit. The slot carries the number's type size, so
    // `ch` in its min-width is one tabular digit at whatever size the breakpoint
    // picked; the rem part covers the gap and the unit after it.
    const readingSlot =
        'font-display inline-flex items-baseline gap-x-2 font-light leading-none tracking-[-0.035em] tabular-nums';
    const fullSize =
        'text-[length:var(--text-reading-sm-size)] sm:text-[length:var(--text-reading-md-size)] md:text-[length:var(--text-reading-size)] short:text-[length:var(--text-reading-md-size)]';
    // Side by side the two readings are always one size, so they read as a
    // pair on one baseline. In a column narrower than 32rem (every phone) that
    // size follows the column, up to the reading scale's 40px, so a four-digit
    // estradiol peak still clears the cyproterone figure on a 320px screen.
    // From 32rem both take the reading scale: 40px, then 52px, then 64px.
    const pairedSize =
        'text-[min(var(--text-reading-sm-size),10cqw)] @min-[32rem]:text-[length:var(--text-reading-sm-size)] @min-[32rem]:sm:text-[length:var(--text-reading-md-size)] @min-[32rem]:md:text-[length:var(--text-reading-size)] @min-[32rem]:short:text-[length:var(--text-reading-md-size)]';
    const slotWidth = (intDigits: number, decimals: number) =>
        `calc(${intDigits + decimals + (decimals ? 0.35 : 0)}ch + 3.25rem)`;

    // The reading the page is about, with the band the chart shades for it.
    // Rail ends sit a decade either side of the band, which is where readings
    // actually land; anything past them pins to the end.
    const primary = isTransmasc
        ? {
              label: t('label.total_t'),
              value: currentT,
              decimals: 0,
              unit: 'ng/dL',
              band: { low: 300, high: 1000 },
              domain: [30, 3000] as [number, number],
          }
        : {
              label: t('label.e2'),
              value: currentLevel,
              decimals: 1,
              unit: 'pg/mL',
              band: { low: 100, high: 200 },
              domain: [10, 1000] as [number, number],
          };

    // The second reading, flush right at the same size as the first: for
    // transmasc, the same total T in nmol/L; for transfem, cyproterone. Only
    // shown once there is something to show: a permanent "CPA --" for anyone
    // not taking it was just noise. An estimate under CPA_MIN_NGML goes in as
    // 0, which reads "--", rather than a washed-out tail that never hits zero.
    const hasCPA = !isTransmasc && events.some(e => e.ester === Ester.CPA);
    const companion = isTransmasc
        ? currentT > 0
            ? { label: '', value: currentT / 28.842, decimals: 1, unit: 'nmol/L' }
            : null
        : hasCPA
          ? {
                label: t('label.cpa_chart'),
                value: currentCPA >= CPA_MIN_NGML ? currentCPA : 0,
                decimals: 1,
                unit: 'ng/mL',
            }
          : null;

    // Once there's data the overview outgrows the reading column other pages
    // keep: in a desktop window the readings and chart sat in a phone's width
    // with the rest of the pane empty either side. The empty state centres
    // itself on this column and stays narrow.
    const overviewColumn = events.length ? 'lg:max-w-[96rem]' : '';

    // A wide but short window (a phone turned sideways) has no height to stack
    // the readings over the chart: the chart started below the fold. There the
    // reading moves into the sidebar, between the name and the pages (portalled
    // into #sidebar-status), and the page beside it starts with the chart at
    // the screen's height. The advisory and the plan follow underneath.
    const chartFirst = showHeader && events.length > 0;
    // Read straight from the DOM: the sidebar is mounted beside this page, and
    // React re-reads the snapshot after committing, so the slot is picked up
    // on the first pass where it exists.
    const sideSlot = React.useSyncExternalStore(
        () => () => {},
        () => document.getElementById('sidebar-status'),
        () => null,
    );
    const sideStatus =
        chartFirst && hasReading && sideSlot
            ? createPortal(
                  <ModelBoundary status={modelStatus} snapshot={modelSnapshot}>
                      <div className="px-[1.375rem] pb-5">
                          {showCats && (
                              <span className="mb-3 flex items-end gap-1.5">
                                  {events.length > 0 && <PixelCat pose="donut" size={64} />}
                                  {labResults.length > 0 && <PixelCat pose="loaf" size={64} />}
                              </span>
                          )}
                          <p className={`text-xs font-medium ${muted}`}>{primary.label}</p>
                          <p className={`${readingSlot} mt-1.5 text-[length:var(--text-reading-sm-size)]`}>
                              {primary.value > 0 ? (
                                  <>
                                      <span className={on}>
                                          <RollingNumber
                                              key={primary.unit}
                                              value={primary.value}
                                              decimals={primary.decimals}
                                          />
                                      </span>
                                      <span className={`text-sm font-normal tracking-normal ${muted}`}>
                                          {primary.unit}
                                      </span>
                                  </>
                              ) : (
                                  <span className={dim}>--</span>
                              )}
                          </p>
                          {companion && companion.value > 0 && (
                              <p className={`mt-1 text-xs tabular-nums ${muted}`}>
                                  {companion.label}{' '}
                                  <RollingNumber
                                      key={companion.unit}
                                      value={companion.value}
                                      decimals={companion.decimals}
                                  />{' '}
                                  {companion.unit}
                              </p>
                          )}
                          {primary.value > 0 && (
                              <div className="mt-3">
                                  <LevelRail
                                      value={primary.value}
                                      band={primary.band}
                                      domain={primary.domain}
                                      label={currentStatus ? t(currentStatus.label) : undefined}
                                      tone={currentStatus?.color}
                                  />
                              </div>
                          )}
                      </div>
                  </ModelBoundary>,
                  sideSlot,
              )
            : null;

    return (
        <div className={chartFirst ? 'touch-short:flex touch-short:flex-col' : undefined}>
            {sideStatus}
            {/* Header and body share one column, centred in the pane. Pinned
                to the left, the readings and chart filled a phone's width of a
                desktop window while the header rule ran the full width under
                them, and the page leaned left. It keeps the full width when the
                heatmap moves beside the chart, so the second reading stays at
                the far edge. */}
            {showHeader && (
                <header
                    className={`pt-6 pb-5 border-b-(length:--hairline) border-[var(--border)] ${chartFirst ? 'touch-short:order-2 touch-short:border-b-0 touch-short:border-t-(length:--hairline) touch-short:pb-10' : ''}`}
                >
                    <div className={`mx-auto px-6 md:px-8 max-w-2xl ${overviewColumn}`}>
                        {hasReading && (
                            <ModelBoundary status={modelStatus} snapshot={modelSnapshot}>
                                <>
                                    {/* Title row. The whole title unfolds the explainer under
                    it, not just the 13px icon after it. */}
                                    <div className="flex items-center justify-between gap-3 mb-4">
                                        <button
                                            type="button"
                                            onClick={() => setIsEstimateInfoOpen(open => !open)}
                                            aria-expanded={isEstimateInfoOpen}
                                            aria-controls="estimate-explainer"
                                            className={`tap-target group inline-flex min-w-0 items-center gap-1.5 text-left text-sm ${isEstimateInfoOpen ? 'text-[var(--text)]' : muted} hover:text-[var(--text)]`}
                                            title={t('status.read_me')}
                                        >
                                            <span className="truncate">{t('status.estimate')}</span>
                                            <Info
                                                size={13}
                                                className="shrink-0 opacity-70 transition-opacity group-hover:opacity-100"
                                            />
                                        </button>
                                        {getCapabilities().remoteBackend && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (!authToken) {
                                                        onAuthRequired();
                                                        return;
                                                    }
                                                    onNavigateToShare();
                                                }}
                                                className={`${muted} tap-target inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 -mr-2 text-xs font-medium hover:text-[var(--text)] hover:bg-[var(--surface-hover)]`}
                                                title={shareCopy.modalDescription}
                                            >
                                                <Share size={14} strokeWidth={1.75} />
                                                {shareCopy.action}
                                            </button>
                                        )}
                                    </div>

                                    {/* What the number is, unfolded in place under the
                    title that asked. It used to open as a dialog. */}
                                    <div
                                        id="estimate-explainer"
                                        className="disclosure"
                                        data-open={isEstimateInfoOpen}
                                        {...(isEstimateInfoOpen ? {} : { inert: '' })}
                                    >
                                        <div className="disclosure-inner">
                                            <div className="pb-5 space-y-3 text-sm leading-relaxed text-[var(--text-muted)] max-w-prose">
                                                <p>{t('modal.estimate.p1')}</p>
                                                <p className="callout text-[var(--text)] font-medium">
                                                    {t('modal.estimate.p2')}
                                                </p>
                                                <p>{t('modal.estimate.p3')}</p>
                                                <p className="text-xs">
                                                    {t('modal.estimate.source')}{' '}
                                                    <a
                                                        href="https://transfemscience.org"
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-[var(--accent-ink)] underline underline-offset-2"
                                                    >
                                                        transfemscience.org
                                                    </a>
                                                </p>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Readings. A grid rather than two flex columns so each row
                    lines up on its own: the labels share a baseline, and so do
                    the two numbers. The second reading always sits top right,
                    beside the first, rather than stacked under its scale, where
                    it took a whole block of the phone's first screen. At the
                    reading scale the pair needs about 320px at 40px and 450px
                    at 64px, so until the column (not the screen: from md the
                    sidebar takes its share) holds 32rem, which is every phone,
                    the second number is set smaller, and the first gives up a
                    little size too where the column is narrower than an
                    ordinary phone's. */}
                                    <div className={`@container ${sideStatus ? 'touch-short:hidden' : ''}`}>
                                        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5 @min-[32rem]:gap-x-6">
                                            {/* Until a blood test anchors the estimate, the way to
                            add one rides beside the label of the reading it would
                            correct: as a line of its own under the scale it took
                            a row of the header to say so. */}
                                            <div className="col-start-1 row-start-1 flex min-w-0 items-baseline gap-3">
                                                <p className={`shrink-0 text-xs font-medium ${muted}`}>
                                                    {primary.label}
                                                </p>
                                                {showCalibrate && (
                                                    <button
                                                        type="button"
                                                        onClick={onNavigateToLab}
                                                        className="tap-target min-w-0 truncate text-xs font-medium text-[var(--accent-ink)] underline decoration-transparent underline-offset-2 transition-colors hover:decoration-current"
                                                    >
                                                        {t('advisory.calibrate.cta')}
                                                    </button>
                                                )}
                                            </div>

                                            {/* Number and unit sit in a slot wide enough for a
                            four-digit reading (two for the second column), so a
                            reading gaining a digit, or counting up from zero on
                            load, doesn't shove the cats or the other column about.
                            The status rides on the tick scale, which a screen
                            reader skips, so it is said here, after the unit. */}
                                            <div className="col-start-1 row-start-2 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                                                <span
                                                    className={`${readingSlot} ${companion ? pairedSize : fullSize}`}
                                                    style={{
                                                        minWidth: companion
                                                            ? undefined
                                                            : slotWidth(4, primary.decimals),
                                                    }}
                                                >
                                                    {primary.value > 0 ? (
                                                        <>
                                                            <span className={on}>
                                                                <RollingNumber
                                                                    key={primary.unit}
                                                                    value={primary.value}
                                                                    decimals={primary.decimals}
                                                                />
                                                            </span>
                                                            <span
                                                                className={`text-sm font-normal tracking-normal ${muted}`}
                                                            >
                                                                {primary.unit}
                                                            </span>
                                                            {currentStatus && (
                                                                <span className="sr-only">
                                                                    {t(currentStatus.label)}
                                                                </span>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <span className={dim}>--</span>
                                                    )}
                                                </span>
                                                {!companion && cats}
                                            </div>

                                            {/* The scale belongs to the first reading and runs the
                            full width under both: kept to the first reading's
                            column on a phone, its 100 and 200 ran together. */}
                                            {primary.value > 0 && (
                                                <div className="col-span-2 col-start-1 row-start-3 mt-0.5">
                                                    <LevelRail
                                                        value={primary.value}
                                                        band={primary.band}
                                                        domain={primary.domain}
                                                        label={currentStatus ? t(currentStatus.label) : undefined}
                                                        tone={currentStatus?.color}
                                                    />
                                                </div>
                                            )}

                                            {companion && (
                                                <>
                                                    {companion.label && (
                                                        <p
                                                            className={`col-start-2 row-start-1 text-right text-xs font-medium ${muted}`}
                                                        >
                                                            {companion.label}
                                                        </p>
                                                    )}
                                                    <span
                                                        className={`${readingSlot} ${pairedSize} col-start-2 row-start-2 justify-end whitespace-nowrap`}
                                                        style={{ minWidth: slotWidth(2, companion.decimals) }}
                                                    >
                                                        {companion.value > 0 ? (
                                                            <>
                                                                <span className={on}>
                                                                    <RollingNumber
                                                                        key={companion.unit}
                                                                        value={companion.value}
                                                                        decimals={companion.decimals}
                                                                    />
                                                                </span>
                                                                <span
                                                                    className={`text-sm font-normal tracking-normal ${muted}`}
                                                                >
                                                                    {companion.unit}
                                                                </span>
                                                            </>
                                                        ) : (
                                                            <span className={dim}>--</span>
                                                        )}
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </>
                            </ModelBoundary>
                        )}

                        {hasAdvisory && (
                            <div className={hasReading ? 'mt-3' : ''}>
                                <DoseAdvisoryNotice advisory={doseAdvisory} hormoneAdvisory={hormoneAdvisory} t={t} />
                            </div>
                        )}

                        {/* Where today stands for each item of the plan, and any medicine
                    about to run out. Untimed plans still count by calendar day.
                    Each row keeps the status under the drug and the actions beside it.
                    The action group can wrap when text is enlarged.
                    The way into the plan closes the list it governs. */}
                        {showPlanBlock && (
                            <div className={hasReading || hasAdvisory ? 'mt-2' : ''}>
                                {plan.map(item => {
                                    const exactH = exactMs / 3600000;
                                    const label = planItemLabel(item, plan, t);
                                    const agenda = planAgenda(item, events, exactMs);
                                    const active = planScheduleOn(item.schedule, localPlanDay(exactMs));
                                    const editingPlacement =
                                        activeDoseEdit?.item.id === item.id ? activeDoseEdit.placement : undefined;
                                    const timedRow = agenda && (
                                        <TimedPlanRow
                                            key={item.id}
                                            item={item}
                                            label={label}
                                            agenda={agenda}
                                            nowH={exactH}
                                            undoableDoseIds={undoableDoseIds}
                                            onLog={onLogPlanItem}
                                            onSkip={onSkipPlanOccurrence}
                                            onUndo={onUndoPlanLog}
                                            onEdit={onEditEvent}
                                            editingPlacement={editingPlacement}
                                            doseEditor={doseEditor}
                                            editDisabled={savingDose}
                                            onEditPlanDose={(trigger, placement) =>
                                                editPlanDose(item, trigger, placement)
                                            }
                                        />
                                    );
                                    // A clock gap can carry a timed row into a day with an active untimed plan.
                                    if (timedRow && active?.clockTimes.length !== 0) {
                                        return <React.Fragment key={item.id}>{timedRow}</React.Fragment>;
                                    }
                                    const { status: st, latestToday: loggedToday } = untimedPlanProgress(
                                        item,
                                        events,
                                        exactH,
                                        agenda,
                                    );
                                    const cadence = active?.everyDays ?? item.everyDays;
                                    const sentence =
                                        st.kind === 'taken'
                                            ? 'plan.taken'
                                            : st.kind === 'rest'
                                              ? st.yesterday && cadence === 2
                                                  ? 'plan.rest_yesterday'
                                                  : 'plan.rest'
                                              : cadence > 1
                                                ? 'plan.due_interval'
                                                : st.done > 0
                                                  ? 'plan.due_partial'
                                                  : 'plan.due';
                                    const labelId = `${rowIdBase}-${item.id}`;
                                    const taken = st.kind === 'taken';
                                    // A rest day's button stays, since an injection day does
                                    // move, but it asks first: one stray tap there wrote a full
                                    // dose days early, and it shifts every estimate after it.
                                    const editing = editingPlacement?.kind === 'untimed';
                                    const requestDoseAction = (action: () => void, confirmLabel: string) => {
                                        if (st.kind !== 'rest') {
                                            action();
                                            return;
                                        }
                                        showDialog(
                                            'confirm',
                                            fill(t('plan.early_confirm'), {
                                                verb: t(`plan.verb.${item.route}`),
                                                day: dueLabel(st.nextH, lang, false, nowH),
                                            }),
                                            action,
                                            { title: label, confirmLabel },
                                        );
                                    };
                                    // The route's drawing heads the row, as it does on the Plan
                                    // page: an ampoule and a dissolving tablet tell estradiol
                                    // valerate from estradiol before either name is read. Asleep
                                    // on a rest day only; a row that is done is not "not yet",
                                    // and keeps its colour.
                                    const text = (
                                        <>
                                            <Doodle name={item.route} size={1.75} asleep={st.kind === 'rest'} />
                                            <span className="min-w-0">
                                                <span
                                                    id={labelId}
                                                    className={`block break-words text-sm ${st.kind === 'due' ? on : muted}`}
                                                >
                                                    {label}
                                                </span>
                                                <span
                                                    className={`block text-xs ${muted} ${loggedToday ? 'transition-colors group-hover:text-[var(--text)]' : ''}`}
                                                >
                                                    {fillNodes(t(sentence), {
                                                        verb: t(`plan.verb.${item.route}`),
                                                        done: st.kind === 'due' && <RollingNumber value={st.done} />,
                                                        total: st.kind === 'due' && <RollingNumber value={st.total} />,
                                                        left: st.kind === 'due' && (
                                                            <RollingNumber value={st.total - st.done} />
                                                        ),
                                                        day:
                                                            st.kind === 'rest' ? (
                                                                <span className="whitespace-nowrap">
                                                                    {dueLabel(st.nextH, lang, false, nowH)}
                                                                </span>
                                                            ) : null,
                                                    })}
                                                    {loggedToday && (
                                                        <span className="whitespace-nowrap">
                                                            {'\u2060'}
                                                            <ChevronRight
                                                                size={13}
                                                                aria-hidden="true"
                                                                className="ms-0.5 inline-block align-[-2px] opacity-70 rtl:-scale-x-100"
                                                            />
                                                        </span>
                                                    )}
                                                </span>
                                            </span>
                                        </>
                                    );
                                    const untimedRow = (
                                        <div role="group" aria-labelledby={labelId} data-plan-dose-row>
                                            <div className="flex flex-wrap items-center justify-between gap-x-3 py-1.5">
                                                {loggedToday ? (
                                                    <button
                                                        type="button"
                                                        data-plan-dose-record
                                                        onClick={() => onEditEvent(loggedToday)}
                                                        className="tap-target group flex min-w-0 flex-1 items-center gap-3 text-start"
                                                    >
                                                        {text}
                                                        <span className="sr-only">{t('modal.dose.edit_title')}</span>
                                                    </button>
                                                ) : (
                                                    <div className="flex min-w-0 flex-1 items-center gap-3">{text}</div>
                                                )}
                                                {/* Undo belongs to the displayed dose. Each action is described by its drug. */}
                                                <div className="-mr-2 ms-auto flex max-w-full flex-wrap items-center justify-end">
                                                    {loggedToday && undoableDoseIds.includes(loggedToday.id) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onUndoPlanLog(loggedToday.id)}
                                                            aria-describedby={labelId}
                                                            className={`${loggingHeaderAction} ${muted} hover:bg-[var(--surface-hover)]`}
                                                        >
                                                            {t('plan.undo')}
                                                        </button>
                                                    )}
                                                    <span className="grid items-center justify-items-end">
                                                        {!taken && (
                                                            <span className="col-start-1 row-start-1 flex flex-wrap items-center justify-end">
                                                                <PlanDoseActions
                                                                    item={item}
                                                                    description={labelId}
                                                                    editing={editing}
                                                                    editDisabled={savingDose}
                                                                    quiet={st.kind !== 'due'}
                                                                    onEdit={trigger => {
                                                                        const open = () =>
                                                                            editPlanDose(item, trigger, {
                                                                                kind: 'untimed',
                                                                            });
                                                                        if (editing) open();
                                                                        else
                                                                            requestDoseAction(
                                                                                open,
                                                                                t('plan.edit_dose'),
                                                                            );
                                                                    }}
                                                                    onDone={() =>
                                                                        requestDoseAction(
                                                                            () => onLogPlanItem(item),
                                                                            t('home.empty_cta'),
                                                                        )
                                                                    }
                                                                />
                                                            </span>
                                                        )}
                                                        <span className="pointer-events-none col-start-1 row-start-1 px-2.5">
                                                            <Tick on={taken} size={18} />
                                                        </span>
                                                    </span>
                                                </div>
                                            </div>
                                            {editing && doseEditor(labelId)}
                                        </div>
                                    );
                                    return (
                                        <React.Fragment key={item.id}>
                                            {untimedRow}
                                            {timedRow}
                                        </React.Fragment>
                                    );
                                })}
                                {/* Each line leads to the stock it is about, so the medicine
                            running out can be recounted or restocked from where the
                            warning is read. It is the only sentence, so all of it keeps
                            the caution colour (see DoseAdvisory). Lines sit edge to edge,
                            so each is a full 44px tall itself rather than a .tap-target,
                            whose area would overlap the next. The chevron is held to the
                            last word (a word joiner, which Chrome ignores before an inline
                            SVG unless the two are kept from wrapping) so it never ends up
                            alone on a line. */}
                                {lowSupplies.map(({ supply, remaining, runOutH }) => {
                                    const name = supplyLabel(supply, t);
                                    return (
                                        <button
                                            key={supply.id}
                                            type="button"
                                            onClick={onNavigateToSupplies}
                                            className="group block min-h-11 w-full py-2.5 text-start text-sm leading-relaxed text-[var(--warning)]"
                                        >
                                            {remaining <= 0 || runOutH === null
                                                ? fill(t('supplies.used_up'), { name })
                                                : fillNodes(t('supplies.running_low'), {
                                                      name,
                                                      n: (
                                                          <RollingNumber
                                                              value={Math.max(0, Math.round((runOutH - nowH) / 24))}
                                                          />
                                                      ),
                                                      date: (
                                                          <span className="whitespace-nowrap">
                                                              {dueLabel(runOutH, lang, false, nowH)}
                                                          </span>
                                                      ),
                                                  })}
                                            <span className="whitespace-nowrap">
                                                {'\u2060'}
                                                <ChevronRight
                                                    size={15}
                                                    aria-hidden="true"
                                                    className="ms-0.5 inline-block align-[-3px] opacity-60 transition-opacity group-hover:opacity-100 rtl:-scale-x-100"
                                                />
                                            </span>
                                        </button>
                                    );
                                })}
                                {/* Beside a second reading the cats have no room on the
                                            number's line, so they sit at the end of this one,
                                            away from both readings' labels. */}
                                <div className="pt-1.5 flex items-end justify-between gap-3">
                                    <button
                                        type="button"
                                        onClick={onNavigateToPlan}
                                        className={`${headerActionAccent} tap-target -ml-2.5`}
                                    >
                                        {t('plan.title')}
                                        <ChevronRight size={15} />
                                    </button>
                                    {hasReading && companion && cats}
                                </div>
                            </div>
                        )}
                    </div>
                </header>
            )}

            {/* On a desktop the dose heatmap sits on the chart's right, a third
                of the row up to its own width, and the chart takes the rest;
                narrower than that it drops underneath. */}
            <main
                className={`w-full mx-auto max-w-2xl px-6 pt-5 md:pb-32 md:px-8 ${overviewColumn} ${chartFirst ? 'touch-short:order-1 touch-short:max-w-none touch-short:pt-4 touch-short:pb-6' : ''}`}
            >
                {events.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-center py-16 px-6">
                        <DoseDoodle className="w-24 h-auto mb-6" />
                        <p className={`text-sm font-semibold ${on} mb-1`}>{t('home.empty_title')}</p>
                        {/* Balanced, so short centred copy breaks evenly rather
                            than leaving one character alone on a second line. */}
                        <p className={`text-sm ${muted} mb-6 max-w-xs text-balance`}>{t('home.empty_subtitle')}</p>
                        {/* Logging a dose is the one thing this page is waiting
                            for, so it is the one terracotta button on it. */}
                        <button onClick={onNavigateToHistory} className="btn-primary">
                            {t('home.empty_cta')}
                        </button>
                        {!showPlanBlock && (
                            <button
                                type="button"
                                onClick={onNavigateToPlan}
                                className={`${headerAction} ${muted} tap-target mt-3`}
                            >
                                {t('plan.title')}
                                <ChevronRight size={15} />
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="flex flex-col gap-8 xl:flex-row xl:items-start xl:gap-10">
                        <div className="min-w-0 xl:flex-2">
                            <ModelBoundary status={modelStatus} snapshot={modelSnapshot}>
                                <ResultChart
                                    sim={simulation}
                                    showAhead={showPrediction}
                                    ahead={simulationAhead}
                                    aheadBasis={simulationAhead ? (plan.length ? 'plan' : 'rhythm') : 'none'}
                                    events={events}
                                    onPointClick={onEditEvent}
                                    labResults={labResults}
                                    calibrationFn={calibrationFn}
                                    modelNowMs={modelNowMs}
                                    isMono={isMono}
                                    fillShort={chartFirst}
                                />
                            </ModelBoundary>
                        </div>
                        <DoseHeatmap events={events} className="min-w-0 xl:flex-1 xl:min-w-[16rem] xl:max-w-[26rem]" />
                    </div>
                )}
                {events.length > 0 && (
                    <div className="mt-6 -mr-2 flex justify-end">
                        <button
                            type="button"
                            onClick={onNavigateToForecast}
                            className={`${headerActionAccent} tap-target`}
                        >
                            {t('forecast.entry')}
                            <ChevronRight size={15} />
                        </button>
                    </div>
                )}
                {getCapabilities().remoteBackend && (
                    <CommunityVotePrompt onVote={onNavigateToCommunityVote} onSignIn={onCommunityVoteSignIn} />
                )}
            </main>
        </div>
    );
};

export default Home;
