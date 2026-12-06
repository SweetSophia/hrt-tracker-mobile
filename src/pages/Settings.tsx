import { HELP_CATEGORIES, visibleHelpCategories } from '../content/help/catalog';
import { readHelpPlatform } from '../content/help/platform';
import { getBuildTarget, getCapabilities } from '../platform/runtime';
import { MOBILE_PROJECT_REPOSITORY, WEB_PROJECT_REPOSITORY } from '../data/projectRepositories';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, ChevronRight, Sliders, Database, Info } from '../components/icons';
import { Lang } from '../i18n/translations';
import { AppTheme } from '../constants';
import { DoseEvent, PKCustomParams } from '../../logic';
import { useHRTMode } from '../contexts/HRTModeContext';
import { usePixelCats, CatStyle } from '../contexts/PixelCatContext';
import Switch from '../components/Switch';
import { settingsSection, rowBleed } from '../components/SettingsListItem';
import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import Tabs, { useSwitchAnimation } from '../components/Tabs';
import { fill } from '../utils/regimenText';
import { voteStatusAt } from '../../communityVote';
import type { AndroidUpdates } from '../hooks/useAndroidUpdates';
import type { AndroidDoseReminders } from '../hooks/useAndroidDoseReminders';
import {
    claimNavigationIntent,
    isLatestNavigationIntent,
    isOverlayActive,
    isOverlayHistoryEvent,
    isOverlayTraversing,
    isSteppingBack,
    navDepth,
    OVERLAY_TRAVERSAL_STALLED,
    pushNavEntry,
    readNavEntry,
    replaceNavEntry,
    resumeFromRootBackstop,
    stepBack,
    TAB_RESELECT,
    type OverlayTraversalStalledDetail,
} from '../hooks/navHistory';

interface SettingsProps {
    androidUpdates?: AndroidUpdates;
    doseReminders?: AndroidDoseReminders | null;
    t: (key: string) => string;
    lang: Lang;
    theme: AppTheme;
    languageOptions: { value: string; label: string }[];
    onClearAllEvents: () => void;
    events: DoseEvent[];
    showDialog: (type: 'alert' | 'confirm', message: string, onConfirm?: () => void) => void;
    onNavigateToDisclaimer: () => void;
    onNavigateToHelp: (category: string) => void;
    onNavigateToOpSec: () => void;
    onNavigateToPKDemos?: () => void;
    onNavigateToModelGuide: () => void;
    onShowIntro: () => void;
    onNavigateToTransparency: () => void;
    onNavigateToCredits: () => void;
    onNavigateToCommunity: () => void;
    weight: number;
    birthYear: number | null;
    ageBeta: boolean;
    setAgeBeta: (v: boolean) => void;
    pkParams: PKCustomParams | null;
    onNavigateToPKParams: () => void;
    onNavigateToHRTMode: () => void;
    onNavigateToLanguage: () => void;
    onNavigateToAppearance: () => void;
    onNavigateToWeight: () => void;
    onNavigateToAge: () => void;
    onNavigateToExport: () => void;
    onNavigateToImport: () => void;
    autoSync: boolean;
    setAutoSync: (v: boolean) => void;
    isLoggedIn: boolean;
    devMode: boolean;
    setDevMode: (v: boolean) => void;
    hideSiteLabel: boolean;
    setHideSiteLabel: (v: boolean) => void;
    showPrediction: boolean;
    setShowPrediction: (v: boolean) => void;
    onNavigateToMilkTea: () => void;
    onNavigateToCatStates: () => void;
    onNavigateToSimulator: () => void;
    isAdmin: boolean;
    onNavigateToAdmin: () => void;
    onNavigateToSupplies: () => void;
    supplyCount: number;
}

type SettingsCat = 'general' | 'data' | 'help' | 'about';
type MobileView = 'list' | SettingsCat;

const rowBase = 'w-full min-h-14 flex items-center justify-between gap-4 py-3.5 text-start';
const rowLabel = 'text-sm text-[var(--text)]';
const rowValue = 'flex items-center gap-1 text-sm text-[var(--text-muted)]';
const muted = 'text-[var(--text-muted)]';
const on = 'text-[var(--text)]';

const section = `glass-lens px-4 py-1 ${settingsSection}`;

/** The heading over a section of rows: sentence case, quiet, and close to its rows. */
const SectionHeading: React.FC<{ title: string }> = ({ title }) => (
    <h2 className="group-heading mb-2! px-1">{title}</h2>
);

const NavRow: React.FC<{ label: string; value?: React.ReactNode; onClick: () => void; disabled?: boolean }> = ({
    label,
    value,
    onClick,
    disabled,
}) => (
    <button
        onClick={onClick}
        disabled={disabled}
        className={`${rowBase} ${rowBleed} flex-wrap gap-y-1 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-transparent`}
    >
        <span className={`${rowLabel} min-w-0 [overflow-wrap:break-word]`}>{label}</span>
        <span className={`${rowValue} ms-auto min-w-0`}>
            {value != null && <span className="min-w-0 text-end [overflow-wrap:break-word]">{value}</span>}
            <ChevronRight size={18} className="shrink-0 opacity-70 rtl:-scale-x-100" />
        </span>
    </button>
);

// The text is the switch's <label>, so a tap on the words (the bigger, more
// natural target on a phone) flips it too. The description is read after the
// name rather than folded into it.
const SwitchRow: React.FC<{
    label: string;
    desc: string;
    checked: boolean;
    onChange: (v: boolean) => void;
    disabled?: boolean;
}> = ({ label, desc, checked, onChange, disabled }) => {
    const id = React.useId();
    return (
        <div className={`${rowBase} flex-wrap gap-y-2 cursor-default`}>
            <label htmlFor={id} className="min-w-0 grow basis-[8rem] cursor-pointer [overflow-wrap:anywhere]">
                <span className={`block ${rowLabel}`}>{label}</span>
                <span id={`${id}-desc`} className={`block text-xs ${muted} mt-0.5`}>
                    {desc}
                </span>
            </label>
            <div className="ms-auto flex shrink-0">
                <Switch
                    id={id}
                    checked={checked}
                    onChange={onChange}
                    label={label}
                    describedBy={`${id}-desc`}
                    disabled={disabled}
                />
            </div>
        </div>
    );
};

const AndroidUpdateSection = ({ updates, t }: { updates: AndroidUpdates; t: SettingsProps['t'] }) => {
    const { state, checking, checkFeedback, pending, failure, download } = updates;
    const available = state?.availableVersion;
    let feedback = '';
    if (checking) feedback = t('androidUpdate.checking');
    else if (checkFeedback === 'failed') feedback = t('androidUpdate.checkError');
    else if (checkFeedback === 'catalogTooLarge') feedback = t('androidUpdate.catalogTooLarge');
    else if (available) feedback = fill(t('androidUpdate.available'), { version: available });
    else if (checkFeedback === 'noRelease') feedback = t('androidUpdate.noRelease');
    else if (checkFeedback === 'checked') feedback = t('androidUpdate.current');

    const settingsError =
        failure === 'toggle'
            ? 'androidUpdate.preferenceError'
            : failure === 'downloadInAbout'
              ? 'androidUpdate.downloadError'
              : 'androidUpdate.openError';
    const actionRow = `${rowBase} ${rowBleed} ${rowLabel} disabled:opacity-60`;
    return (
        <div>
            <SectionHeading title={t('androidUpdate.title')} />
            <div className={section}>
                {state && (
                    <div className={rowBase}>
                        <span className={rowLabel}>{t('androidUpdate.installed')}</span>
                        <bdi className={rowValue}>{state.installedVersion}</bdi>
                    </div>
                )}
                <button type="button" className={actionRow} onClick={updates.checkNow} disabled={checking}>
                    {t('androidUpdate.check')}
                </button>
                <SwitchRow
                    label={t('androidUpdate.automatic')}
                    desc={t('androidUpdate.automaticDescription')}
                    checked={state?.automatic ?? false}
                    onChange={updates.setAutomatic}
                    disabled={!state || !!pending}
                />
                {available && (
                    <button
                        type="button"
                        className={actionRow}
                        onClick={() => updates.downloadRelease(available, 'about')}
                        disabled={!!pending}
                    >
                        {t('androidUpdate.download')}
                    </button>
                )}
                {available && (
                    <button
                        type="button"
                        className={actionRow}
                        onClick={() => updates.openRelease(available, 'about')}
                        disabled={!!pending}
                    >
                        {t('androidUpdate.view')}
                    </button>
                )}
            </div>
            <p aria-live="polite" className={`mt-1 text-sm ${muted} empty:mt-0`}>
                {feedback}
            </p>
            <p aria-live="polite" className={`mt-1 text-sm ${muted} empty:mt-0`}>
                {(failure === 'toggle' || failure === 'openInAbout' || failure === 'downloadInAbout') &&
                    t(settingsError)}
                {download?.surface === 'about' &&
                    fill(t(`androidUpdate.${download.status}`), { version: download.version })}
            </p>
        </div>
    );
};

const DoseReminderSection = ({ reminders, t }: { reminders: AndroidDoseReminders; t: SettingsProps['t'] }) => {
    const { status, pending, error, partialSchedule, settingsError } = reminders;
    const feedback = status?.cleanupPending
        ? t('doseReminder.cleanupPending')
        : status?.enabled
          ? !status.notificationsAllowed
              ? t('doseReminder.blocked')
              : !status.exactAlarmsAllowed
                ? t('doseReminder.approximate')
                : null
          : null;
    return (
        <div>
            <SectionHeading title={t('settings.section.reminders')} />
            <div className={section}>
                <SwitchRow
                    label={t('doseReminder.title')}
                    desc={t('doseReminder.description')}
                    checked={status?.enabled ?? false}
                    disabled={!status || pending}
                    onChange={reminders.setEnabled}
                />
                {status?.enabled && !status.notificationsAllowed && (
                    <NavRow
                        label={t('doseReminder.notificationsSettings')}
                        onClick={() => reminders.openSettings('notifications')}
                    />
                )}
                {status?.enabled && status.notificationsAllowed && !status.exactAlarmsAllowed && (
                    <NavRow label={t('doseReminder.allowExact')} onClick={() => reminders.openSettings('exact')} />
                )}
                {/* The reminders may already be off, in which case the offer
                    is to retry the cleanup of the reminder data rather than
                    the reminders. While the native side is working the row
                    is disabled: a press then would be swallowed by the hook,
                    not acted on. */}
                {(error || status?.cleanupPending) && (
                    <NavRow
                        label={status?.cleanupPending ? t('doseReminder.cleanupRetry') : t('doseReminder.retry')}
                        onClick={reminders.retry}
                        disabled={pending}
                    />
                )}
            </div>
            {feedback && (
                <p role="status" className={`mt-1 text-sm ${muted}`}>
                    {feedback}
                </p>
            )}
            {partialSchedule && (
                <p role="status" className={`mt-1 text-sm ${muted}`}>
                    {t('doseReminder.partialSchedule')}
                </p>
            )}
            {feedback && settingsError && (
                <p role="status" className={`mt-1 text-sm ${muted}`}>
                    {t('doseReminder.settingsUnavailable')}
                </p>
            )}
        </div>
    );
};

// Hard stops rather than a smooth blend, in equal fifths — the flag's stripes
// are even, and anything else reads as a lopsided swatch.
const CAT_STYLE_SWATCHES: { id: CatStyle; background: string }[] = [
    {
        id: 'flag',
        background:
            'linear-gradient(180deg, var(--pixel-blue) 0 20%, var(--pixel-pink) 20% 40%, var(--pixel-white) 40% 60%, var(--pixel-pink) 60% 80%, var(--pixel-blue) 80% 100%)',
    },
    { id: 'blue', background: 'var(--pixel-blue)' },
    { id: 'pink', background: 'var(--pixel-pink)' },
];

const CAT_ORDER: readonly SettingsCat[] = ['general', 'data', 'about', 'help'];
const MOBILE_ORDER: readonly MobileView[] = ['list', ...CAT_ORDER];

let _savedCat: SettingsCat = 'general';

// On a phone the category drilled into is a level of its own for the system
// Back, so it lives in the history entry pushed on the way in (navHistory)
// rather than in a module variable. That also makes it last as long as it
// should: Back from one of its pages lands in it again, while leaving by a
// tab drops it, so the Settings tab opens on the list, not on whichever
// category was open last.
const mobileViewFromHistory = (help = true): MobileView => {
    const entry = readNavEntry();
    const cat = entry?.view === 'settings' ? entry.cat : undefined;
    if (cat === 'help' && !help) return 'list';
    return CAT_ORDER.find(c => c === cat) ?? 'list';
};

// Out of a category back through history, so the entry pushed on the way in
// is not left behind for the next Back; popstate then shows the list.
const leaveMobileCat = (setMobileView: (v: MobileView) => void) => {
    if (readNavEntry()?.cat) stepBack();
    else setMobileView('list');
};

const Settings: React.FC<SettingsProps> = ({
    androidUpdates,
    doseReminders,
    t,
    lang,
    theme,
    languageOptions,
    onClearAllEvents,
    events,
    showDialog,
    onNavigateToDisclaimer,
    onNavigateToHelp,
    onNavigateToOpSec,
    onNavigateToPKDemos,
    onNavigateToModelGuide,
    onShowIntro,
    onNavigateToTransparency,
    onNavigateToCredits,
    onNavigateToCommunity,
    weight,
    birthYear,
    ageBeta,
    setAgeBeta,
    pkParams,
    onNavigateToPKParams,
    onNavigateToHRTMode,
    onNavigateToLanguage,
    onNavigateToAppearance,
    onNavigateToWeight,
    onNavigateToAge,
    onNavigateToExport,
    onNavigateToImport,
    autoSync,
    setAutoSync,
    isLoggedIn,
    devMode,
    setDevMode,
    hideSiteLabel,
    setHideSiteLabel,
    showPrediction,
    setShowPrediction,
    onNavigateToMilkTea,
    onNavigateToCatStates,
    onNavigateToSimulator,
    isAdmin,
    onNavigateToAdmin,
    onNavigateToSupplies,
    supplyCount,
}) => {
    const { mode } = useHRTMode();
    const { showCats, setShowCats, catStyle, setCatStyle } = usePixelCats();
    const helpTopics = visibleHelpCategories(HELP_CATEGORIES, readHelpPlatform());
    const showHelp = helpTopics.length > 0;
    const [cat, setCat] = useState<SettingsCat>(_savedCat === 'help' && !showHelp ? 'general' : _savedCat);
    const [mobileView, setMobileView] = useState<MobileView>(() => mobileViewFromHistory(showHelp));
    const pendingMobileCat = useRef<{ cat: SettingsCat; seq: number; retriedRoot?: boolean } | null>(null);
    // A hint, not a countdown: the row is read when Settings opens. The page
    // behind it always has the live status.
    const [voteClosed] = useState(() => voteStatusAt(Math.floor(Date.now() / 1000)) === 'closed');

    const selectCat = (c: SettingsCat) => {
        _savedCat = c;
        setCat(c);
    };

    const openMobileCat = useCallback((c: SettingsCat) => {
        _savedCat = c;
        setCat(c);
        setMobileView(c);
        const entry = readNavEntry();
        if (entry?.cat) replaceNavEntry('settings', entry.depth, c);
        else pushNavEntry('settings', navDepth() + 1, c);
    }, []);

    const enterMobileCat = (c: SettingsCat) => {
        if (isSteppingBack()) return;
        const seq = claimNavigationIntent();
        if (resumeFromRootBackstop() || isOverlayTraversing()) {
            pendingMobileCat.current = { cat: c, seq };
            return;
        }
        openMobileCat(c);
    };

    const exitMobileCat = () => leaveMobileCat(setMobileView);

    // The system Back (or Forward) moving between the list and a category,
    // and the Settings tab tapped again while a category is open.
    useEffect(() => {
        const syncMobileView = (includeBackstop = false) => {
            const entry = readNavEntry();
            if (!entry || entry.overlay) return;
            if (entry.view === 'settings' && (includeBackstop || entry.depth >= 0)) {
                setMobileView(mobileViewFromHistory(showHelp));
            } else if (includeBackstop && entry.depth === -1) {
                setMobileView('list');
            }
        };
        const resumeMobileCat = () => {
            const next = pendingMobileCat.current;
            if (!next || isOverlayTraversing() || isSteppingBack()) return false;
            pendingMobileCat.current = null;
            if (!isLatestNavigationIntent(next.seq)) return false;
            const entry = readNavEntry();
            if (entry?.view !== 'settings' || entry.depth !== 0 || entry.overlay) return false;
            openMobileCat(next.cat);
            return true;
        };
        const onPop = () => {
            if (resumeMobileCat()) return;
            if (isOverlayHistoryEvent()) {
                if (!isOverlayTraversing() && !isSteppingBack()) syncMobileView(false);
                return;
            }
            syncMobileView(false);
        };
        const onStalled = (event: Event) => {
            if (isOverlayTraversing() || isOverlayActive()) return;
            const next = pendingMobileCat.current;
            if (next && !isLatestNavigationIntent(next.seq)) {
                pendingMobileCat.current = null;
            } else if (next) {
                const entry = readNavEntry();
                if (entry?.depth === -1 && !next.retriedRoot && resumeFromRootBackstop()) {
                    next.retriedRoot = true;
                    return;
                }
                const atDestination = (event as CustomEvent<OverlayTraversalStalledDetail>).detail?.atDestination;
                if (atDestination && resumeMobileCat()) return;
                pendingMobileCat.current = null;
            }
            syncMobileView(true);
        };
        const onReselect = (e: Event) => {
            const detail = (e as CustomEvent<{ view: string; seq?: number }>).detail;
            if (detail?.view !== 'settings') return;
            if (pendingMobileCat.current && detail.seq !== undefined && detail.seq < pendingMobileCat.current.seq) {
                return;
            }
            pendingMobileCat.current = null;
            leaveMobileCat(setMobileView);
        };
        window.addEventListener('popstate', onPop);
        window.addEventListener(OVERLAY_TRAVERSAL_STALLED, onStalled);
        window.addEventListener(TAB_RESELECT, onReselect);
        return () => {
            window.removeEventListener('popstate', onPop);
            window.removeEventListener(OVERLAY_TRAVERSAL_STALLED, onStalled);
            window.removeEventListener(TAB_RESELECT, onReselect);
        };
    }, [openMobileCat, showHelp]);

    const navTo = (fn: () => void, forCat: SettingsCat) => {
        _savedCat = forCat;
        fn();
    };

    const catAnim = useSwitchAnimation(cat, CAT_ORDER);
    const mobileAnim = useSwitchAnimation(mobileView, MOBILE_ORDER);

    // Each hint names what people come looking for in that category, so the
    // weight and the prediction switch can be found from this first screen.
    const cats: { id: SettingsCat; label: string; Icon: React.ElementType; hint: string }[] = [
        {
            id: 'general',
            label: t('settings.group.general'),
            Icon: Sliders,
            hint: [t('status.weight'), t('settings.theme'), t('settings.prediction')].join(t('list.sep')),
        },
        {
            id: 'data',
            label: t('settings.group.data'),
            Icon: Database,
            hint: [t('export.title'), t('import.title')].join(t('list.sep')),
        },
        {
            id: 'about',
            label: t('settings.group.about'),
            Icon: Info,
            hint: [t('drawer.model_title'), t('transparency.title')].join(t('list.sep')),
        },
        ...(showHelp
            ? [
                  {
                      id: 'help' as const,
                      label: t('help.title'),
                      Icon: Bookmark,
                      hint: helpTopics.map(topic => t(topic.titleKey)).join(t('list.sep')),
                  },
              ]
            : []),
    ];

    // Each category is a stack of sections, each under a short heading in
    // sentence case. Space alone grouped them before, and a section of one row
    // (Supplies) read as a row that had come loose from the rest.
    const renderGeneral = () => (
        <div className="space-y-8">
            {/* The funding vote and, once it closes, the addresses. Kept at
                the top because the About tab was too easy to miss. A
                first-party build has no remote vote, so the door stays shut. */}
            {getCapabilities().remoteBackend && (
                <>
                    <SectionHeading title={t('settings.section.support')} />
                    <div className={section}>
                        <NavRow
                            label={t('settings.support.title')}
                            value={t(voteClosed ? 'settings.support.value_closed' : 'settings.support.value_open')}
                            onClick={() => navTo(onNavigateToCommunity, 'general')}
                        />
                    </div>
                </>
            )}

            {/* What the model is fed. */}
            <SectionHeading title={t('settings.section.model')} />
            <div className={section}>
                <NavRow
                    label={t('settings.hrt_mode')}
                    value={t(mode === 'transfem' ? 'mode.transfem' : 'mode.transmasc')}
                    onClick={() => navTo(onNavigateToHRTMode, 'general')}
                />
                <NavRow
                    label={t('status.weight')}
                    value={`${weight} kg`}
                    onClick={() => navTo(onNavigateToWeight, 'general')}
                />
                <SwitchRow
                    label={t('settings.age_beta')}
                    desc={t('settings.age_beta_desc')}
                    checked={ageBeta}
                    onChange={setAgeBeta}
                />
                {/* Only worth showing once the beta itself is on. */}
                {ageBeta && (
                    <NavRow
                        label={t('settings.age')}
                        value={
                            birthYear === null ? t('settings.age_unset') : String(new Date().getFullYear() - birthYear)
                        }
                        onClick={() => navTo(onNavigateToAge, 'general')}
                    />
                )}
                <NavRow
                    label={t('settings.pk_params')}
                    value={
                        pkParams && (
                            <span className="text-xs text-[var(--warning)] font-medium mr-1">{t('pk.customized')}</span>
                        )
                    }
                    onClick={() => navTo(onNavigateToPKParams, 'general')}
                />
            </div>

            {/* What's left on hand. */}
            <SectionHeading title={t('settings.section.supplies')} />
            <div className={section}>
                <NavRow
                    label={t('supplies.title')}
                    value={supplyCount > 0 ? fill(t('supplies.count'), { n: supplyCount }) : undefined}
                    onClick={() => navTo(onNavigateToSupplies, 'general')}
                />
            </div>

            {doseReminders && <DoseReminderSection reminders={doseReminders} t={t} />}

            {/* How the app looks and speaks. */}
            <SectionHeading title={t('settings.section.display')} />
            <div className={section}>
                <NavRow
                    label={t('drawer.lang')}
                    value={languageOptions.find(o => o.value === lang)?.label ?? lang}
                    onClick={() => navTo(onNavigateToLanguage, 'general')}
                />
                <NavRow
                    label={t('settings.theme')}
                    value={t(`theme.${theme}`)}
                    onClick={() => navTo(onNavigateToAppearance, 'general')}
                />
                <SwitchRow
                    label={t('settings.prediction')}
                    desc={t('settings.prediction_desc')}
                    checked={showPrediction}
                    onChange={setShowPrediction}
                />
                <SwitchRow
                    label={t('settings.pixel_cats')}
                    desc={t('settings.pixel_cats_desc')}
                    checked={showCats}
                    onChange={setShowCats}
                />
                {/* Only worth showing once the cats themselves are on. */}
                {showCats && (
                    <div className={`${rowBase} flex-wrap gap-y-2 cursor-default`}>
                        <span className={rowLabel}>{t('settings.cat_style')}</span>
                        <div className="flex items-center gap-2.5">
                            {CAT_STYLE_SWATCHES.map(({ id, background }) => (
                                <button
                                    key={id}
                                    onClick={() => setCatStyle(id)}
                                    aria-label={t(`settings.cat_style.${id}`)}
                                    title={t(`settings.cat_style.${id}`)}
                                    aria-pressed={catStyle === id}
                                    className={`h-6 w-6 shrink-0 rounded-full border-(length:--hairline) border-[var(--border)] ${
                                        catStyle === id
                                            ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]'
                                            : ''
                                    }`}
                                    style={{ background }}
                                />
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Desktop reaches the admin area from the left nav rail; on mobile that
                rail doesn't exist, so this is the only way in. */}
            {isAdmin && (
                <div className="md:hidden">
                    <SectionHeading title={t('settings.section.admin')} />
                    <div className={section}>
                        <NavRow label={t('admin.dashboard')} onClick={() => navTo(onNavigateToAdmin, 'general')} />
                    </div>
                </div>
            )}
        </div>
    );

    const renderData = () => (
        <div className="space-y-8">
            {getCapabilities().remoteBackend && isLoggedIn && (
                <div>
                    <SectionHeading title={t('settings.section.sync')} />
                    <div className={section}>
                        <SwitchRow
                            label={t('settings.auto_sync')}
                            desc={t('settings.auto_sync_desc')}
                            checked={autoSync}
                            onChange={setAutoSync}
                        />
                    </div>
                </div>
            )}

            <SectionHeading title={t('settings.section.backup')} />
            <div className={section}>
                <NavRow label={t('export.title')} onClick={() => navTo(onNavigateToExport, 'data')} />
                <NavRow label={t('import.title')} onClick={() => navTo(onNavigateToImport, 'data')} />
            </div>

            {/* Destructive, so it sits apart from Export and Import rather than one row under them.
                The count says how much goes before the tap, not only in the confirm. */}
            <SectionHeading title={t('settings.section.clear')} />
            <div className={section}>
                <button
                    onClick={onClearAllEvents}
                    disabled={!events.length}
                    className={`${rowBase} ${events.length ? rowBleed : 'row-bleed opacity-45 cursor-not-allowed'}`}
                >
                    <span className={`text-sm ${events.length ? 'text-[var(--danger)]' : rowLabel}`}>
                        {t('drawer.clear')}
                    </span>
                    {events.length > 0 && (
                        <span className={`${rowValue} tabular-nums`}>
                            {events.length === 1
                                ? t('timeline.records_one')
                                : t('timeline.records_n').replace('{n}', String(events.length))}
                        </span>
                    )}
                </button>
            </div>
        </div>
    );

    const renderAbout = () => (
        <div className="space-y-8">
            {androidUpdates && <AndroidUpdateSection updates={androidUpdates} t={t} />}
            <SectionHeading title={t('settings.section.about')} />
            <div className={section}>
                <NavRow label={t('drawer.model_title')} onClick={() => navTo(onNavigateToModelGuide, 'about')} />
                <NavRow
                    label={t('drawer.github')}
                    onClick={() =>
                        showDialog('confirm', t('drawer.github_confirm'), () =>
                            window.open(
                                getBuildTarget() === 'mobile' ? MOBILE_PROJECT_REPOSITORY : WEB_PROJECT_REPOSITORY,
                                '_blank',
                                'noopener,noreferrer',
                            ),
                        )
                    }
                />
                {getCapabilities().remoteBackend && (
                    <NavRow label={t('transparency.title')} onClick={() => navTo(onNavigateToTransparency, 'about')} />
                )}
                <NavRow
                    label={getBuildTarget() === 'mobile' ? t('mobileCredits.title') : 'Credits'}
                    onClick={() => navTo(onNavigateToCredits, 'about')}
                />
                <NavRow label={t('drawer.disclaimer')} onClick={() => navTo(onNavigateToDisclaimer, 'about')} />
                <NavRow label={t('opsec.title')} onClick={() => navTo(onNavigateToOpSec, 'about')} />
                {/* The intro only ever shows itself once, so this is the only way back
                    to it — and the only way anyone who skipped it can read it. */}
                <NavRow label={t('settings.show_intro')} onClick={onShowIntro} />
            </div>

            <SectionHeading title={t('settings.section.developer')} />
            <div className={section}>
                {/* The two teaching pages work with made-up numbers and LaTeX, so they
                    sit with the other things for people who read the code. */}
                <NavRow label={t('pk_demo.title')} onClick={() => navTo(onNavigateToPKDemos ?? (() => {}), 'about')} />
                <SwitchRow
                    label={t('settings.developer_mode')}
                    desc={t('settings.developer_mode_desc')}
                    checked={devMode}
                    onChange={setDevMode}
                />
                {devMode && getBuildTarget() === 'web' && (
                    <SwitchRow
                        label={t('settings.hide_site_label')}
                        desc={t('settings.hide_site_label_desc')}
                        checked={hideSiteLabel}
                        onChange={setHideSiteLabel}
                    />
                )}
                {devMode && (
                    <NavRow label={t('settings.cat_states')} onClick={() => navTo(onNavigateToCatStates, 'about')} />
                )}
                {devMode && (
                    <NavRow label={t('settings.simulator')} onClick={() => navTo(onNavigateToSimulator, 'about')} />
                )}
                {devMode && (
                    <NavRow label={t('settings.milk_tea_egg')} onClick={() => navTo(onNavigateToMilkTea, 'about')} />
                )}
            </div>
        </div>
    );

    // Called, not mounted as <Component />: a component declared inside render is
    // a new type every render, so React would tear the rows down on each toggle
    // and a keyboard user's focus would drop off the switch they just pressed.
    const renderHelp = () => (
        <div className={section}>
            {helpTopics.map(category => (
                <NavRow
                    key={category.id}
                    label={t(category.titleKey)}
                    onClick={() => navTo(() => onNavigateToHelp(category.id), 'help')}
                />
            ))}
        </div>
    );

    const catContent = (id: SettingsCat) => {
        if (id === 'general') return renderGeneral();
        if (id === 'data') return renderData();
        if (id === 'help') return renderHelp();
        return renderAbout();
    };

    return (
        <div className="relative md:pb-32">
            {/* ── Mobile: the category list, then one category ─────────── */}
            <div className="md:hidden">
                {mobileView === 'list' ? (
                    <PageHeader title={t('nav.settings')} />
                ) : (
                    <PageHeader onBack={exitMobileCat} title={cats.find(c => c.id === mobileView)?.label} reflow />
                )}
                {/* Keep the sticky header outside the keyed content wrapper so
                    the header bar stays flush edge-to-edge while category cards
                    settle smoothly over the live atmospheric glass canvas. */}
                <div key={mobileView} className={`${PAGE_COLUMN} mt-3 ${mobileAnim}`}>
                    {mobileView === 'list' ? (
                        <div className={section}>
                            {cats.map(({ id, label, Icon, hint }) => (
                                <button
                                    key={id}
                                    onClick={() => enterMobileCat(id)}
                                    // The rule starts after the 36px tile and its 12px gap.
                                    style={{ '--divider-inset': '3rem' } as React.CSSProperties}
                                    className={`${rowBase} ${rowBleed}`}
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-md)] bg-[var(--glass-track)] border border-[var(--glass-border)]">
                                            <Icon size={20} strokeWidth={1.75} className="text-[var(--accent-ink)]" />
                                        </div>
                                        <div className="text-start">
                                            <p className={`text-sm font-medium ${on}`}>{label}</p>
                                            <p className={`text-xs ${muted} mt-0.5`}>{hint}</p>
                                        </div>
                                    </div>
                                    <ChevronRight
                                        size={18}
                                        className={`${muted} shrink-0 opacity-70 rtl:-scale-x-100`}
                                    />
                                </button>
                            ))}
                        </div>
                    ) : (
                        catContent(mobileView as SettingsCat)
                    )}
                </div>
            </div>

            {/* ── Desktop: the same header and column as every other page,
                with the categories as tabs under the title. A second nav rail
                beside the app's own sidebar pushed the whole page left. ── */}
            <div className="hidden md:block">
                <PageHeader title={t('nav.settings')} />
                <div className={`${PAGE_COLUMN} mt-3`}>
                    <Tabs tabs={cats} value={cat} onChange={selectCat} className="mb-4" />
                    <div key={cat} className={catAnim}>
                        {catContent(cat)}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Settings;
