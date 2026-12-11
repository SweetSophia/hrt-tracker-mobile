import { UiSession } from './hooks/uiSession';
import {
    RecordBoundary,
    StorageStatus,
    usePortablePreference,
    useDevicePreference,
    useApplicationRuntime,
    useRecordController,
} from './contexts/RecordsContext';
import {
    Suspense,
    useState,
    useEffect,
    useLayoutEffect,
    useMemo,
    useCallback,
    useRef,
    useSyncExternalStore,
} from 'react';
import { useTranslation, LanguageProvider } from './contexts/LanguageContext';
import { useDialog, DialogProvider } from './contexts/DialogContext';
import { HRTModeProvider, useHRTMode } from './contexts/HRTModeContext';
import { PixelCatProvider } from './contexts/PixelCatContext';
import ErrorBoundary from './components/ErrorBoundary';
import PageLoading from './components/PageLoading';
import { isAppTheme, type AppTheme } from './constants';
import { isColorPalette, type ColorPalette } from './appearance/palettes';
import { DoseEvent, encryptData } from '../logic';
import { backupFailureKind, protectBackupDocument } from './utils/backupDocument';
import { DocumentTooLargeError } from './platform/contracts/files';
import { v4 as uuidv4 } from 'uuid';
import { PlanItem, planEvent, type PlanDoseAdjustment } from './utils/plan';
import type { PlanOccurrence } from './utils/planOccurrences';
import { resolveReminder } from './utils/doseReminders';
import { parseCloudBackup } from './utils/cloudBackup';
import {
    classifyCompleteBackupOutcome,
    completeBackupPreviewFingerprint,
    type CompleteBackupMergeResult,
    type CompleteBackupPreview,
} from './utils/backupBundle';
import {
    describeCompleteBackupExportWarning,
    describeCompleteBackupFailure,
    describeCompleteBackupPreview,
    describeCompleteBackupReplace,
    describeCompleteBackupReplaceFailure,
    describeCompleteBackupResult,
    describeUnreadableCompleteBackup,
    isPartialReplaceFailure,
} from './utils/backupWarnings';
import { useAppData } from './hooks/useAppData';
import type { ReportEstimateSource } from './reports/types';
import { ModelStatus } from './components/ModelStatus';
import { useAppNavigation, tabForView, ViewKey } from './hooks/useAppNavigation';
import { isSteppingBack } from './hooks/navHistory';
import { appBackOwners, BACK_PRIORITY } from './application/backNavigation';
import { hasLauncherShortcutBlocker, useLauncherShortcut } from './hooks/useLauncherShortcut';
import { useAndroidDoseReminders } from './hooks/useAndroidDoseReminders';
import { useDoseWidgets } from './hooks/useDoseWidgets';
import { useHormoneWidget } from './hooks/useHormoneWidget';
import DoseReminderReview from './components/DoseReminderReview';
import DoseWidgetReview from './components/DoseWidgetReview';
import { useLiveShareSync } from './hooks/useLiveShareSync';
import { describeSyncError, useCloudSync } from './hooks/useCloudSync';

import Sidebar from './components/Sidebar';
import BottomNav from './components/BottomNav';
import QuickLogSheet from './components/QuickLogSheet';
import { supportsViewTransitions } from './motion/viewMove';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { cloudService } from './services/cloud';

// Pages
import Home from './pages/Home';
import PublicShare from './pages/PublicShare';
import Onboarding, { markOnboardingSeen, shouldShowOnboarding } from './pages/Onboarding';
import { parseShareFragment } from './services/shareCrypto';
import {
    Plan,
    Forecast,
    Supplies,
    History,
    Lab,
    CalibrationSettings,
    Settings,
    Account,
    Admin,
    SessionsPage,
    HrtSecurityPage,
    F2fPage,
    TwoFactorPage,
    ChangePasswordPage,
    DeleteAccountPage,
    EditProfilePage,
    EditAvatarPage,
    PKParamsPage,
    HRTModeSettings,
    LanguageSettings,
    AppearanceSettings,
    WeightSettings,
    AgeSettings,
    ExportSettings,
    ImportSettings,
    TransparencySettings,
    Credits,
    CommunityVote,
    Disclaimer,
    Help,
    OpSec,
    PKDemos,
    ModelGuide,
    CalibrationGuide,
    MilkTeaEasterEgg,
    CatStates,
    Simulator,
    ShareSettings,
} from './routes/lazyPages';
import SiteNoticeBanner from './components/SiteNotice';
import { HELP_CATEGORIES, visibleHelpCategories } from './content/help/catalog';
import { readHelpPlatform } from './content/help/platform';
import { getBuildTarget, getCapabilities } from './platform/runtime';
import JsDependencyNotice from './components/JsDependencyNotice';
import UpdatePrompt from './components/UpdatePrompt';
import AndroidUpdateNotice from './components/AndroidUpdateNotice';
import { useAndroidUpdates } from './hooks/useAndroidUpdates';
import { copyText } from './utils/clipboard';
import { fill } from './utils/regimenText';

const AppContent = ({ session }: { session: UiSession }) => {
    const { t, lang, setLang } = useTranslation();
    const { showDialog } = useDialog();
    const { mode } = useHRTMode();
    const { user, token, logout } = useAuth();
    const [twoFAEnabled, setTwoFAEnabled] = useState(false);
    // --- Prediction curve: the Overview chart carried on past "now", dashed,
    // on the plan's doses. Off unless switched on in Settings; a display
    // preference, so it stays on the device. ---
    const runtime = useApplicationRuntime();
    const { controller, state: records } = useRecordController();
    const recordScope = records.status === 'ready' ? records.scope : undefined;
    const mountedRecordScope = useRef<typeof recordScope>(undefined);
    useLayoutEffect(() => {
        mountedRecordScope.current = recordScope;
        return () => {
            mountedRecordScope.current = undefined;
        };
    }, [recordScope]);
    const hasCurrentRecords = useCallback(() => {
        const current = controller.getState();
        return (
            current.status === 'ready' && current.scope === recordScope && mountedRecordScope.current === recordScope
        );
    }, [controller, recordScope]);
    const androidUpdates = useAndroidUpdates(runtime.androidUpdates);
    const [showPrediction, setShowPrediction] = usePortablePreference('app-show-prediction', raw => raw === 'true');
    const pendingScreenExport = useRef<AbortController | null>(null);
    const cancelScreenExport = useCallback(() => {
        pendingScreenExport.current?.abort();
    }, []);
    const {
        currentView,
        currentTab,
        move,
        handleViewChange,
        handleTabSelect,
        mainScrollRef,
        navItems,
        isViewActive,
        hasPendingNavigation,
    } = useAppNavigation(user, session, cancelScreenExport);
    // Cancel work tied to the outgoing screen when a view update commits or
    // record scope changes unmount this component.
    useLayoutEffect(() => cancelScreenExport, [cancelScreenExport, currentView]);
    const withPrediction = showPrediction && currentView === 'home';

    // Use Custom Hooks
    const {
        events,
        weight,
        setWeight,
        birthYear,
        setBirthYear,
        modelBirthYear,
        labResults,
        doseTemplates,
        simulation,
        modelStatus,
        projectionStatus,
        retryModel,
        runForecast,
        runDemo,
        modelNowMs,
        reportModel,
        modelSnapshot,
        calibrationFn,
        calibrationMethod,
        setCalibrationMethod,
        calibrationHistoryMode,
        setCalibrationHistoryMode,
        ageBeta,
        setAgeBeta,
        modelSettings,
        calibration,
        currentLevel,
        currentCPA,
        plan,
        recordRevision,
        reminderResync,
        savePlanItem,
        deletePlanItem,
        changePlanOccurrence,
        changeWidgetDose,
        currentT,
        currentStatus,
        simulationAhead,
        predictionE2,
        groupedEvents,
        addEvents,
        historicalDoseActions,
        updateEvent,
        deleteEvent,
        deleteEvents,
        clearAllEvents,
        saveLabResults,
        deleteLabResult,
        clearLabResults,
        addTemplate,
        deleteTemplate,
        addQuickDose,
        deleteQuickDose,
        quickDoses,
        pkParams,
        setPkParams,
        clearPkParams,
        prepareImportedData,
        mergeImportedData,
        buildExportPayload,
        readOtherReportMode,
        buildCompleteBackupBundle,
        previewCompleteBackupBundle,
        applyCompleteBackupBundle,
        replaceCompleteBackupBundle,
        applySyncedState,
        scope,
        readyScope,
        currentTime,
        refreshCurrentTime,
        regimens,
        supplies,
        saveSupply,
        deleteSupply,
    } = useAppData(showDialog, { withPrediction });
    const nowH = currentTime.getTime() / 3600000;
    const reportSimulation = reportModel?.simulation ?? (modelStatus === 'ready' ? simulation : null);
    const reportCalibrationFn = reportModel?.calibration.factorFn ?? calibrationFn;
    const reportModelNowH = (reportModel?.modelNowMs ?? modelNowMs ?? currentTime.getTime()) / 3_600_000;
    const reportEstimate = useMemo<ReportEstimateSource | undefined>(
        () =>
            reportSimulation
                ? {
                      mode,
                      events,
                      simulation: reportSimulation,
                      calibrationFn: reportCalibrationFn,
                      nowH: reportModelNowH,
                  }
                : undefined,
        [mode, events, reportSimulation, reportCalibrationFn, reportModelNowH],
    );
    // How far ahead a supply counts as running low. A preference, so it stays on the device.
    const [supplyLeadDays, setSupplyLeadDays] = usePortablePreference('hrt-supply-lead-days', raw => Number(raw) || 14);

    useLiveShareSync({
        authToken: token,
        mode,
        events,
        simulation,
        modelReady: modelStatus === 'ready',
        calibrationFn,
    });

    // --- Local UI state ---
    // A dose on the Overview's chart sent here to be changed: History opens
    // it in place, where every other dose is edited.
    const [editFromOverview, setEditFromOverview] = useState<string | null>(null);
    const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
    const [isQuickAddLabOpen, setIsQuickAddLabOpen] = useState(false);
    const [doseSheet, setDoseSheet] = useState<'quick' | 'history' | 'onboarding' | null>(null);
    const isQuickLogSheetOpen = doseSheet !== null;
    const quickLogTriggerRef = useRef<HTMLElement | null>(null);
    // Signing in happens on Account, the one place its form lives. A feature
    // that needs an account (Share) sends people there and says why, and once
    // they're in, carries on to where they were going instead of leaving them
    // to find the button they had already pressed.
    const [afterSignIn, setAfterSignInState] = useState<ViewKey | null>(() => session.getAfterSignIn());
    const setAfterSignIn = useCallback(
        (view: ViewKey | null) => {
            session.setAfterSignIn(view);
            setAfterSignInState(view);
        },
        [session],
    );
    const [signInReason, setSignInReason] = useState<'share' | 'vote' | undefined>(undefined);
    // The vote page can be opened from Settings or from the Overview nudge;
    // its Back button returns to wherever it was opened from.
    const [communityVoteReturn, setCommunityVoteReturn] = useState<ViewKey>('settings');
    // Navigating to Account can be deferred while the history entry it was
    // opened from unwinds. Only clear the reason once Account was actually
    // reached and then left; otherwise this effect runs on the page that sent
    // the user there and wipes the reason before the form can show it.
    const accountVisited = useRef(false);
    const requireSignIn = (reason?: 'share' | 'vote', then?: ViewKey) => {
        setSignInReason(reason);
        setAfterSignIn(then ?? null);
        handleViewChange('account');
    };
    const openCommunityVote = (from: ViewKey) => {
        setCommunityVoteReturn(from);
        handleViewChange('settings-community');
    };
    const signInForCommunityVote = (from: ViewKey) => {
        setCommunityVoteReturn(from);
        requireSignIn('vote', 'settings-community');
    };
    useEffect(() => {
        if (!user || !afterSignIn) return;
        const next = afterSignIn;
        setAfterSignIn(null);
        setSignInReason(undefined);
        handleViewChange(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user, afterSignIn]);
    // Left Account without signing in: the reason no longer applies.
    useEffect(() => {
        if (currentView === 'account') {
            accountVisited.current = true;
            return;
        }
        if (!accountVisited.current) return;
        accountVisited.current = false;
        setAfterSignIn(null);
        setSignInReason(undefined);
    }, [currentView, setAfterSignIn]);

    // --- Auto-sync preference ---
    // Storage key kept from when this only ever uploaded, so an existing
    // preference carries over rather than silently resetting to on.
    const [autoSync, setAutoSync] = useDevicePreference('app-auto-backup', raw => raw !== 'false');

    // --- First run ---
    const [showOnboarding, setShowOnboarding] = useState(() => shouldShowOnboarding(runtime));
    const [offerPastDoses, setOfferPastDoses] = useState(false);
    const reminderReview = session.reminderReview;
    const reminder = useSyncExternalStore(reminderReview.subscribe, reminderReview.getSnapshot);
    const reminderTarget = reminder?.target;
    const closeReminder = () => {
        if (reminder && reminder.saveStatus !== 'saving' && hasCurrentRecords()) reminderReview.replaceHead(reminder);
    };
    const [shortcutNotice, setShortcutNotice] = useState(0);
    useEffect(() => {
        if (shortcutNotice === 0) return;
        const timeout = window.setTimeout(() => setShortcutNotice(0), 6000);
        return () => window.clearTimeout(timeout);
    }, [shortcutNotice]);

    const openDoseEntry = () => {
        setShortcutNotice(0);
        setIsQuickAddOpen(true);
        handleViewChange('history');
    };
    const openQuickLog = (trigger?: HTMLElement | null) => {
        if (typeof HTMLDialogElement === 'undefined' || typeof HTMLDialogElement.prototype.showModal !== 'function') {
            // Reuse History's inline editor on older engines. Navigating away from
            // another active editor here would discard its draft.
            if (hasLauncherShortcutBlocker() || appBackOwners.hasActiveOwner()) {
                setShortcutNotice(attempt => attempt + 1);
                return;
            }
            openDoseEntry();
            return;
        }
        quickLogTriggerRef.current =
            trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        setDoseSheet('quick');
    };
    const openPastDoses = (trigger: HTMLButtonElement, source: 'history' | 'onboarding') => {
        quickLogTriggerRef.current = trigger;
        setOfferPastDoses(false);
        setDoseSheet(source);
    };
    useLauncherShortcut(showOnboarding ? null : t('btn.add'), action => {
        if (showOnboarding || (!isQuickLogSheetOpen && currentView === 'history' && isQuickAddOpen)) return;
        if (
            isSteppingBack() ||
            hasLauncherShortcutBlocker() ||
            (currentView === 'lab' && isQuickAddLabOpen) ||
            editFromOverview ||
            appBackOwners.hasActiveOwner()
        ) {
            if (action === 'add-dose') setShortcutNotice(attempt => attempt + 1);
            return;
        }
        if (action === 'overview') {
            refreshCurrentTime();
            handleViewChange('home');
            return;
        }
        openDoseEntry();
    });
    const doseReminders = useAndroidDoseReminders(
        session.reminderSchedule,
        mode,
        plan,
        events,
        recordRevision,
        reminderResync,
        currentTime.getTime(),
        {
            title: t('doseReminder.notificationTitle'),
            body: t('doseReminder.notificationBody'),
            channel: t('doseReminder.channel'),
        },
        target => {
            if (!hasCurrentRecords()) return;
            reminderReview.enqueue(target);
            if (showOnboarding) return;
            refreshCurrentTime();
            // Keep an existing editor intact. The reminder will be waiting in Overview.
            if (
                isSteppingBack() ||
                hasLauncherShortcutBlocker() ||
                (currentView === 'history' && isQuickAddOpen) ||
                (currentView === 'lab' && isQuickAddLabOpen) ||
                editFromOverview ||
                appBackOwners.hasActiveOwner()
            )
                return;
            handleViewChange('home');
        },
    );
    const isWidgetReady = useCallback(
        () => !showOnboarding && hasCurrentRecords(),
        [showOnboarding, hasCurrentRecords],
    );
    useHormoneWidget(
        !showOnboarding,
        modelStatus === 'ready' && modelNowMs === currentTime.getTime() ? modelNowMs : undefined,
        currentLevel,
        currentT,
        currentCPA,
        labResults,
        simulation,
        calibrationFn,
    );
    const doseWidgets = useDoseWidgets({
        isReady: isWidgetReady,
        isBlocked: () =>
            isSteppingBack() ||
            hasLauncherShortcutBlocker() ||
            (currentView === 'history' && isQuickAddOpen) ||
            (currentView === 'lab' && isQuickAddLabOpen) ||
            !!editFromOverview ||
            appBackOwners.hasActiveOwner(),
        openEdit: eventId => {
            setEditFromOverview(eventId);
            handleViewChange('history');
        },
        changeWidgetDose,
        nowMs: currentTime.getTime(),
    });
    const reminderBlocked = useSyncExternalStore(
        appBackOwners.subscribe,
        () => !!reminderTarget && appBackOwners.hasActiveOwner(BACK_PRIORITY.form),
    );
    const canPresentReminder = !showOnboarding && currentView === 'home' && !reminderBlocked;
    const acknowledgeReminder = doseReminders?.acknowledgeOpen;
    const presentedToken = canPresentReminder ? reminderTarget?.token : undefined;
    useEffect(() => {
        if (presentedToken && hasCurrentRecords()) acknowledgeReminder?.(presentedToken);
    }, [acknowledgeReminder, hasCurrentRecords, presentedToken]);

    // --- Developer mode (unlocks the milk tea easter egg) ---
    const [devMode, setDevMode] = useDevicePreference('app-dev-mode', raw => raw === 'true');

    // A page whose guard below has gone false (signed out, developer mode
    // off) renders nothing, leaving a blank screen. The browser's Forward can
    // land on one after a sign-out, and an expired sign-in can leave one open,
    // so step up to the page it belongs to.
    const [helpTopicId, setHelpTopicId] = useState<string>();
    const helpTopics = visibleHelpCategories(HELP_CATEGORIES, readHelpPlatform());
    const helpTopic = helpTopics.find(topic => topic.id === helpTopicId) ?? helpTopics[0];
    const pageGone =
        (!token &&
            (currentView === 'share' ||
                currentView === 'sessions' ||
                currentView === 'two-factor' ||
                currentView === 'edit-avatar' ||
                currentView === 'edit-profile' ||
                currentView === 'change-password' ||
                currentView === 'delete-account' ||
                currentView === 'hrt-security' ||
                currentView === 'f2f')) ||
        (!devMode &&
            (currentView === 'settings-milk-tea' ||
                currentView === 'settings-cat-states' ||
                currentView === 'settings-simulator')) ||
        (!ageBeta && currentView === 'settings-age') ||
        (currentView === 'settings-help' && !helpTopic);
    useEffect(() => {
        if (pageGone) handleViewChange(tabForView(currentView));
    }, [pageGone, currentView, handleViewChange]);

    // --- Site label: the host name strip above the mobile view. Switched off
    // from Settings while developer mode is on, and kept off after that. ---
    const [hideSiteLabel, setHideSiteLabel] = usePortablePreference('app-hide-site-label', raw => raw === 'true');
    const [theme, setTheme] = usePortablePreference<AppTheme>('app-theme', raw => (isAppTheme(raw) ? raw : 'system'));
    const [palette, setPalette] = usePortablePreference<ColorPalette>('app-palette', raw =>
        isColorPalette(raw) ? raw : 'terracotta',
    );
    const [reducedTransparency, setReducedTransparency] = useDevicePreference(
        'app-reduced-transparency',
        raw => raw === 'true',
    );

    // Dialogs stay open across renders, so their callbacks must not keep the
    // arrays/functions captured when the dialog opened. Every confirm path
    // re-previews and applies through this latest snapshot instead.
    const completeBackupRef = useRef({
        preview: previewCompleteBackupBundle,
        apply: applyCompleteBackupBundle,
        replace: replaceCompleteBackupBundle,
        build: buildCompleteBackupBundle,
    });
    useEffect(() => {
        completeBackupRef.current = {
            preview: previewCompleteBackupBundle,
            apply: applyCompleteBackupBundle,
            replace: replaceCompleteBackupBundle,
            build: buildCompleteBackupBundle,
        };
    });
    // Two-way sync with the cloud backup: pull, reconcile, push. Replaces both
    // the upload-only auto-backup and the startup "your data differs" prompt —
    // the prompt could only add records the cloud had and this device lacked, so
    // edits and deletions stayed unresolved and it reappeared every launch.
    const syncState = useCloudSync({
        token,
        userId: user?.id ?? null,
        enabled: getCapabilities().remoteBackend && autoSync,
        // Never touch the cloud while the data layer is mid-switch between
        // accounts or modes: the payload would mix one account's in-memory
        // records with another's storage keys.
        ready: readyScope === scope,
        buildPayload: buildExportPayload,
        applyRemote: applySyncedState,
        events,
        labResults,
        doseTemplates,
        weight,
        birthYear,
        pkParams,
        plan,
        modelSettings,
    });

    // Apply the stored appearance before the first app frame is painted.
    useLayoutEffect(() => {
        const root = window.document.documentElement;

        const applyTheme = (isDark: boolean) => {
            root.classList.remove('light', 'dark');
            root.classList.add(isDark ? 'dark' : 'light');
            // The browser's own bar takes this colour: Android's status bar
            // and toolbar, an installed app's title bar. index.html's white is
            // right until the theme is applied (and for the shared view,
            // which applies none), but it stayed white over a dark page.
            // --bg of each theme, as hex because not every browser reads
            // oklch() in this tag.
            document
                .querySelectorAll('meta[name="theme-color"]')
                .forEach(meta => meta.setAttribute('content', isDark ? '#0b1326' : '#eef2fa'));
        };

        // Black & white uses the original light palette under its grayscale filter.
        const isMono = theme === 'mono';
        root.classList.toggle('mono', isMono);
        root.dataset.palette = isMono ? 'terracotta' : palette;
        root.dataset.reducedTransparency = reducedTransparency ? 'true' : 'false';

        if (theme === 'system') {
            const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
            applyTheme(mediaQuery.matches);
            const handleChange = (e: MediaQueryListEvent) => applyTheme(e.matches);
            mediaQuery.addEventListener('change', handleChange);
            return () => mediaQuery.removeEventListener('change', handleChange);
        } else {
            applyTheme(theme === 'dark');
        }
    }, [theme, palette, reducedTransparency]);

    const languageOptions = useMemo(
        () => [
            { value: 'zh', label: '简体中文' },
            { value: 'zh-TW', label: '正體中文' },
            { value: 'yue', label: '廣東話' },
            { value: 'en', label: 'English' },
            { value: 'de', label: 'Deutsch' },
            { value: 'ja', label: '日本語' },
            { value: 'ko', label: '한국어' },
            { value: 'tr', label: 'Türkçe' },
            { value: 'ru', label: 'Русский' },
            { value: 'uk', label: 'Українська' },
        ],
        [],
    );

    // An import replaces the records on this device (and, with sync on, on
    // every device), so it asks first whenever there is something to lose, in
    // either HRT mode: a backup carries both. Restoring a backup onto an empty
    // device stays a single step, and a file with nothing usable in it is
    // reported as such before anything is asked. Resolves to whether the
    // import went through, so the paste box keeps its text after a Cancel.
    const confirmImport = (parsed: unknown): Promise<boolean> =>
        new Promise(resolve => {
            const apply = prepareImportedData(parsed);
            if (!apply) {
                showDialog('alert', t('drawer.import_error'));
                resolve(false);
                return;
            }
            const run = () => resolve(apply());
            const { modes } = buildExportPayload();
            if (Object.values(modes).every(m => !m.events.length && !m.labResults.length && !m.doseTemplates.length)) {
                run();
                return;
            }
            showDialog('confirm', t('import.replace_confirm'), run, {
                danger: true,
                title: t('import.replace_title'),
                confirmLabel: t('import.replace_btn'),
                onCancel: () => resolve(false),
            });
        });

    // General import merges complete bundles. The dedicated Replace action has
    // its own validation, preview and confirmation below.
    const confirmCompleteBackupImport = (parsed: unknown): Promise<boolean> =>
        new Promise(resolve => {
            const rejectUnreadable = (unreadable: CompleteBackupPreview) => {
                console.warn('Complete backup not imported:', unreadable.errors.join(' / '));
                showDialog('alert', describeUnreadableCompleteBackup(unreadable, t));
                resolve(false);
            };

            const preview = completeBackupRef.current.preview(parsed);
            if (!preview.ok) {
                rejectUnreadable(preview);
                return;
            }
            if (preview.issues.length || preview.conflicts.length) {
                console.warn('Complete backup preview:', {
                    issues: preview.issues.length,
                    conflicts: preview.conflicts.length,
                });
            }

            const run = async () => {
                let result: CompleteBackupMergeResult | null;
                try {
                    result = await completeBackupRef.current.apply(parsed);
                    if (!result) {
                        resolve(false);
                        return;
                    }
                } catch (err) {
                    console.error(err);
                    showDialog('alert', describeCompleteBackupFailure(err, t));
                    resolve(false);
                    return;
                }
                const outcome = classifyCompleteBackupOutcome(result);
                showDialog('alert', describeCompleteBackupResult(result, outcome, t));
                resolve(outcome !== 'nothing');
            };

            const openPreview = (current: CompleteBackupPreview) => {
                showDialog(
                    'confirm',
                    describeCompleteBackupPreview(current, { t, lang, user }),
                    () => {
                        // The active arrays can change while a dialog is open.
                        // Recompute at confirm time; if the visible outcome
                        // changed, show it again instead of applying stale consent.
                        const latest = completeBackupRef.current.preview(parsed);
                        if (!latest.ok) {
                            rejectUnreadable(latest);
                            return;
                        }
                        if (completeBackupPreviewFingerprint(latest) !== completeBackupPreviewFingerprint(current)) {
                            openPreview(latest);
                            return;
                        }
                        if (latest.scalars.calibration?.action !== 'overwrite') {
                            run();
                            return;
                        }
                        // Calibration changes how PK estimates are interpreted.
                        // It gets its own explicit confirmation instead of
                        // riding on the merge. Apply re-previews again, so a
                        // change during this dialog cannot bypass the latest
                        // conflict/block decisions.
                        showDialog(
                            'confirm',
                            t('import.bundle_calibration_confirm'),
                            () => {
                                const finalPreview = completeBackupRef.current.preview(parsed);
                                if (!finalPreview.ok) {
                                    rejectUnreadable(finalPreview);
                                    return;
                                }
                                run();
                            },
                            {
                                danger: true,
                                title: t('import.bundle_calibration_confirm_title'),
                                confirmLabel: t('import.bundle_calibration_confirm_btn'),
                                onCancel: () => resolve(false),
                            },
                        );
                    },
                    {
                        // A merge that only adds records is not a red-button
                        // action; one that deletes local records is.
                        danger: current.stats.removed > 0,
                        title: t('import.bundle_preview_title'),
                        confirmLabel: t('import.bundle_merge_btn'),
                        onCancel: () => resolve(false),
                    },
                );
            };

            openPreview(preview);
        });

    /**
     * Replace, unlike merge, may not silently drop or block a category: the
     * file has to describe the whole store. Scalars the format may omit
     * (weight, PK parameters) and preferences are optional.
     */
    const confirmCompleteBackupReplace = (parsed: unknown): Promise<boolean> =>
        new Promise(resolve => {
            const optionalMissing = new Set(['weight', 'pkParams', 'preferences']);
            const requiredMissing = (preview: CompleteBackupPreview) =>
                preview.missing.filter(path => !optionalMissing.has(path));
            const reject = (preview: CompleteBackupPreview) => {
                console.warn('Complete backup cannot replace this device:', {
                    errors: preview.errors,
                    issues: preview.issues.length,
                    missing: requiredMissing(preview).length,
                });
                showDialog('alert', t('import.bundle_invalid'));
                resolve(false);
            };

            const preview = completeBackupRef.current.preview(parsed);
            if (!preview.ok || preview.issues.length > 0 || requiredMissing(preview).length > 0) {
                reject(preview);
                return;
            }

            const run = async () => {
                try {
                    const result = await completeBackupRef.current.replace(parsed);
                    if (!result) {
                        resolve(false);
                        return;
                    }
                    showDialog('alert', t('import.replace_complete_success'));
                    resolve(true);
                } catch (err) {
                    console.error(err);
                    // A partial write leaves its journal behind, and the store
                    // half replaced. Reloading runs the recovery before
                    // anything reads or syncs it, instead of asking the person
                    // to know to reload.
                    showDialog(
                        'alert',
                        describeCompleteBackupReplaceFailure(err, t),
                        isPartialReplaceFailure(err) ? () => window.location.reload() : undefined,
                    );
                    resolve(false);
                }
            };

            const open = (current: CompleteBackupPreview, fingerprint: string) => {
                showDialog(
                    'confirm',
                    describeCompleteBackupReplace(current, { t, lang, user }),
                    () => {
                        // The active arrays can change while the dialog is open.
                        // Replacing them without showing the new contents would
                        // be consent to a different operation.
                        const latest = completeBackupRef.current.preview(parsed);
                        if (!latest.ok || latest.issues.length > 0 || requiredMissing(latest).length > 0) {
                            reject(latest);
                            return;
                        }
                        const latestFingerprint = completeBackupPreviewFingerprint(latest);
                        if (latestFingerprint !== fingerprint) {
                            open(latest, latestFingerprint);
                            return;
                        }
                        run();
                    },
                    {
                        danger: true,
                        title: t('import.replace_complete_title'),
                        confirmLabel: t('import.replace_complete_btn'),
                        onCancel: () => resolve(false),
                    },
                );
            };

            open(preview, completeBackupPreviewFingerprint(preview));
        });

    const handleEditEvent = (e: DoseEvent) => {
        if (isSteppingBack()) return;
        setEditFromOverview(e.id);
        handleViewChange('history');
    };
    // One tap on the Overview logs a plan item's dose. Every dose logged this
    // way is kept, newest last, so the taps can be taken back one at a time:
    // three doses in a day are three taps and three undos.
    const [planLogs, setPlanLogs] = useState<{ eventId: string; addedIds: string[] }[]>([]);
    // Overview and reminder confirmation share a write for the same slot and record scope.
    const handleLogPlanItem = (
        item: PlanItem,
        occurrence?: PlanOccurrence,
        adjustment?: PlanDoseAdjustment,
    ): Promise<boolean> => {
        if (!hasCurrentRecords()) return Promise.resolve(false);
        const timed = occurrence ?? (adjustment?.placement.kind === 'slot' ? adjustment.placement : undefined);
        return reminderReview.runPlanWrite(
            timed?.id ?? item.id,
            async () => {
                const eventId = uuidv4();
                const addedIds =
                    timed || adjustment
                        ? await changePlanOccurrence(item.id, timed?.slot ?? null, {
                              kind: 'take',
                              eventId,
                              removalId: uuidv4(),
                              adjustment,
                          })
                        : await addEvents([planEvent(item, eventId, Date.now())], item.replacePreviousPatch);
                if (!addedIds?.length) return false;
                if (hasCurrentRecords()) setPlanLogs(logs => [...logs, { eventId, addedIds }]);
                return true;
            },
            { joinPending: !adjustment },
        );
    };
    const confirmReminder = async () => {
        if (!reminder || reminder.saveStatus === 'saving' || !hasCurrentRecords()) return;
        const { target } = reminder;
        const attempt = { target, saveStatus: 'saving' } as const;
        if (!reminderReview.replaceHead(reminder, attempt)) return;
        let saved: boolean;
        try {
            const match = resolveReminder(target, mode, plan, events, Date.now());
            saved = !match || (await handleLogPlanItem(match.item, match.occurrence));
        } catch {
            saved = false;
        }
        reminderReview.replaceHead(attempt, saved ? undefined : { target, saveStatus: 'failed' });
    };
    const handleUndoPlanLog = async (eventId: string) => {
        const log = planLogs.find(entry => entry.eventId === eventId);
        if (!log || !events.some(event => event.id === eventId)) return;
        if (!(await deleteEvents(log.addedIds))) return;
        setPlanLogs(logs => logs.filter(entry => entry !== log));
    };
    const undoableDoseIds = planLogs
        .filter(log => events.some(event => event.id === log.eventId))
        .map(log => log.eventId);

    // Says whether the copy landed, and nothing more: Export shows the result
    // in place on its Copy row, so a success alert on top only cost a tap,
    // and a failed write used to be swallowed while the row still said "copied".
    const handleQuickExport = async (): Promise<boolean> => {
        if (events.length === 0 && labResults.length === 0) {
            showDialog('alert', t('drawer.empty_export'));
            return false;
        }
        const exportData = buildExportPayload();
        const json = JSON.stringify(exportData, null, 2);
        try {
            await copyText(json);
            return true;
        } catch (err) {
            console.error('Failed to copy: ', err);
            return false;
        }
    };

    const saveJson = (text: string, filename: string) =>
        runtime.files.save({
            name: filename,
            mimeType: 'application/json',
            bytes: new TextEncoder().encode(text),
        });

    const handleExportConfirm = async (encrypt: boolean, customPassword?: string): Promise<string | null> => {
        const isBrowserExport = encrypt && runtime.backend !== 'offline';
        if (isBrowserExport && !isViewActive('settings-export')) return null;
        const controller = isBrowserExport ? new AbortController() : null;
        if (controller) pendingScreenExport.current = controller;
        const signal = controller?.signal;
        try {
            const json = JSON.stringify(buildExportPayload(), null, 2);
            const date = new Date().toISOString().split('T')[0];
            if (!encrypt) {
                await saveJson(json, `hrt-dosages-${date}.json`);
                return null;
            }
            const { data, password } = await encryptData(json, customPassword);
            // Keep the password UI available when the browser dispatches the file.
            // Navigation can already be in progress while Export is on screen.
            if (signal?.aborted) return null;
            const result = await saveJson(data, `hrt-dosages-encrypted-${date}.json`);
            return !signal?.aborted && !customPassword && (result === 'saved' || result === 'download-requested')
                ? password
                : null;
        } catch {
            if (!signal?.aborted) showDialog('alert', t('export.file_failed'));
            return null;
        } finally {
            if (pendingScreenExport.current === controller) pendingScreenExport.current = null;
        }
    };

    const saveCompleteBackup = async (password?: string): Promise<boolean> => {
        // Snapshot at the user's final confirmation, including the readable-file warning.
        let report: ReturnType<typeof buildCompleteBackupBundle>;
        try {
            report = completeBackupRef.current.build();
        } catch (err) {
            console.warn('Complete backup build failed:', backupFailureKind(err));
            showDialog('alert', t('export.complete_failed'));
            return false;
        }
        const protectedFile = password !== undefined;
        const controller = protectedFile ? new AbortController() : null;
        if (controller) pendingScreenExport.current = controller;
        try {
            const text = protectedFile
                ? await protectBackupDocument(JSON.stringify(report.bundle), password)
                : JSON.stringify(report.bundle, null, 2);
            if (controller?.signal.aborted) return false;
            const prefix = protectedFile ? 'hrt-complete-backup-encrypted' : 'hrt-complete-backup';
            const result = await saveJson(text, `${prefix}-${new Date().toISOString().split('T')[0]}.json`);
            if (result === 'cancelled') return false;
            if (report.issues.length) console.warn('Complete backup export: validation issues', report.issues.length);
            if (report.invalidRecords > 0) {
                showDialog('alert', t('export.complete_skipped').replace('{n}', String(report.invalidRecords)));
            }
            return true;
        } catch (err) {
            if (!controller?.signal.aborted) {
                showDialog(
                    'alert',
                    t(err instanceof DocumentTooLargeError ? 'export.complete_too_large' : 'export.file_failed'),
                );
            }
            return false;
        } finally {
            if (pendingScreenExport.current === controller) pendingScreenExport.current = null;
        }
    };
    const handleProtectedCompleteBackupExport = (password: string) =>
        isViewActive('settings-export') ? saveCompleteBackup(password) : Promise.resolve(false);
    const handleCompleteBackupExport = () => {
        const warning = describeCompleteBackupExportWarning(t);
        showDialog(
            'confirm',
            warning.message,
            () => {
                void saveCompleteBackup();
            },
            {
                danger: true,
                title: warning.title,
                confirmLabel: warning.confirmLabel,
            },
        );
    };

    // Reconcile, then upload — not a plain upload. Every save inserts a new
    // newest revision with no "only if unchanged", so writing without reading
    // first would let one device's press erase a dose another device deleted.
    // Works with auto-sync switched off; refuses when the cloud copy is
    // encrypted and unreadable here, rather than replacing it with plaintext.
    const handleCloudSave = async () => {
        if (!token) {
            requireSignIn();
            return;
        }
        const { outcome, errorCode } = await syncState.syncNow();
        // A locked cloud copy is not a failure to retry — it is a password this
        // device hasn't been given. Say so, rather than the flat "save failed"
        // that sent people pressing the button again to no effect. A failure
        // likewise names its cause: the worker's error code picks the line.
        if (outcome === 'error') {
            showDialog('alert', `${t('account.cloud_save_failed')} ${describeSyncError(errorCode, t)}`);
            return;
        }
        showDialog(
            'alert',
            t(
                outcome === 'synced'
                    ? 'account.cloud_save_success'
                    : outcome === 'locked'
                      ? 'account.cloud_save_locked'
                      : 'account.cloud_save_failed',
            ),
        );
    };

    const handleCloudLoad = async (backupId?: string) => {
        if (!token) {
            requireSignIn();
            return;
        }
        try {
            let parsed: unknown;
            let timestamp: number;
            if (backupId) {
                const backup = await cloudService.loadOne(token, backupId);
                parsed = await parseCloudBackup(backup.data);
                timestamp = backup.created_at;
            } else {
                // Metadata first, then fetch only the newest body.
                const metas = await cloudService.listMeta(token);
                if (!metas || metas.length === 0) {
                    showDialog('alert', t('account.no_cloud_backups'));
                    return;
                }
                const newest = metas.reduce((a, b) => (b.created_at > a.created_at ? b : a));
                const latest = await cloudService.loadOne(token, newest.id);
                parsed = await parseCloudBackup(latest.data);
                timestamp = latest.created_at;
            }
            if (!parsed) {
                showDialog('alert', t('account.cloud_load_failed'));
                return;
            }
            const apply = prepareImportedData(parsed);
            if (!apply) {
                showDialog('alert', t('account.cloud_load_failed'));
                return;
            }
            showDialog(
                'confirm',
                (t('account.load_confirm') as string).replace('{time}', new Date(timestamp * 1000).toLocaleString()),
                () => {
                    void apply();
                },
                { danger: true },
            );
        } catch (e) {
            showDialog('alert', t('account.cloud_load_failed'));
        }
    };

    const handleCloudMerge = async (backupId: string) => {
        if (!token) {
            requireSignIn();
            return;
        }
        try {
            const backup = await cloudService.loadOne(token, backupId);
            const parsed = await parseCloudBackup(backup.data);
            if (!parsed) {
                showDialog('alert', t('account.merge_cloud_failed'));
                return;
            }
            mergeImportedData(parsed);
        } catch (e) {
            showDialog('alert', t('account.merge_cloud_failed'));
        }
    };

    // Takes over the whole screen rather than sitting in the view stack: the
    // intro is where language and HRT mode get chosen, and leaving the nav up
    // would let someone tab away with both still on their defaults.
    if (showOnboarding) {
        return (
            <>
                <div className="atmosphere-canvas" aria-hidden="true" />
                <StorageStatus />
                <Onboarding
                    runDemo={runDemo}
                    session={session}
                    languageOptions={languageOptions}
                    weight={weight}
                    onWeightChange={setWeight}
                    plan={plan}
                    nowMs={currentTime.getTime()}
                    onAddPlanItem={savePlanItem}
                    onDeletePlanItem={deletePlanItem}
                    onDone={() => {
                        const firstRun = shouldShowOnboarding(runtime);
                        markOnboardingSeen(runtime);
                        if (runtime.getState().device['app-onboarded'] !== 'true') return;
                        setShowOnboarding(false);
                        if (firstRun) setOfferPastDoses(true);
                        if (reminderTarget) {
                            refreshCurrentTime();
                            handleViewChange('home');
                        }
                    }}
                />
            </>
        );
    }

    const shortcutFeedback = (getBuildTarget() === 'mobile' || shortcutNotice > 0) && (
        <div
            role="status"
            aria-atomic="true"
            className={
                isQuickLogSheetOpen
                    ? 'shrink-0'
                    : 'pointer-events-none absolute inset-x-4 bottom-[calc(var(--nav-clearance)+env(safe-area-inset-bottom,0px))] z-30 md:bottom-4'
            }
        >
            {shortcutNotice > 0 && (
                <p
                    key={shortcutNotice}
                    className="mx-auto w-fit max-w-md wrap-break-word rounded-[var(--radius-md)] border-(length:--hairline) border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--text)] shadow-[var(--shadow-sm)]"
                >
                    {fill(t('launcher.finish_current'), { action: t('btn.add') })}
                </p>
            )}
        </div>
    );

    return (
        <div className="relative h-[100dvh] w-full bg-transparent flex flex-col md:flex-row font-sans text-[var(--text)] select-none overflow-hidden">
            <div className="atmosphere-canvas" aria-hidden="true" />
            <a
                href="#main-content"
                className="skip-link"
                onClick={event => {
                    event.preventDefault();
                    mainScrollRef.current?.focus();
                }}
            >
                {t('nav.skip_to_main')}
            </a>
            <Sidebar
                navItems={navItems}
                currentView={
                    currentView === 'settings-community' && navItems.some(item => item.id === 'settings-community')
                        ? 'settings-community'
                        : currentTab
                }
                onViewChange={view => {
                    if (view === 'settings-community' && currentView !== 'settings-community') {
                        setCommunityVoteReturn(currentView);
                    }
                    handleTabSelect(view);
                }}
                modelReady={modelStatus === 'ready'}
                onQuickLog={openQuickLog}
                quickLogLabel={t('quick_log.aria')}
            />
            <div className="app-main-col flex-1 flex flex-col overflow-hidden w-full bg-transparent relative z-10">
                {getBuildTarget() === 'mobile' ? (
                    <div aria-hidden="true" className="shrink-0 pt-[env(safe-area-inset-top,0px)]" />
                ) : (
                    <div
                        className={`md:hidden shrink-0 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] ${hideSiteLabel ? '' : 'pb-1 text-center text-xs font-medium tracking-wide text-muted select-none'}`}
                    >
                        {!hideSiteLabel && window.location.hostname}
                    </div>
                )}

                {/* Operator banner. Outside the scroller and keyed off nothing in
                    this component, so it stays put across view changes. */}
                {!isQuickLogSheetOpen && <StorageStatus />}
                <JsDependencyNotice />
                {getCapabilities().remoteBackend && <SiteNoticeBanner />}
                <UpdatePrompt />
                {androidUpdates && <AndroidUpdateNotice updates={androidUpdates} />}
                {!isQuickLogSheetOpen && shortcutFeedback}
                {/* Where a prompt goes when nothing on the page was pressed to
                    put it under (contexts/DialogContext.tsx). */}
                <div id="prompt-slot" className="relative z-30 shrink-0" />
                {doseWidgets && <DoseWidgetReview {...doseWidgets} />}

                {/* The page scroller sits transparently above `.atmosphere-canvas`
                    so frosted glass surfaces blur the live aurora continuously;
                    root-level view transitions (motion.css) preserve the composited
                    glass across push/pop moves. */}
                <main
                    id="main-content"
                    tabIndex={-1}
                    ref={mainScrollRef}
                    key={currentView}
                    className={`main-view flex-1 flex flex-col overflow-y-auto scrollbar-hide scroll-pb-nav bg-transparent ${supportsViewTransitions || (move !== 'push' && move !== 'pop') ? '' : `view-in-${move}`}`}
                >
                    {offerPastDoses && currentView === 'home' && (
                        <section className="glass-lens mx-4 mt-4 rounded-[var(--radius-lg)] p-4">
                            <h2 className="font-display font-semibold">{t('history.past.prompt_title')}</h2>
                            <p className="mt-1 text-sm text-[var(--text-muted)]">{t('history.past.prompt_body')}</p>
                            <div className="mt-3 flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    className="btn-primary logging-touch-target"
                                    onClick={event => openPastDoses(event.currentTarget, 'onboarding')}
                                >
                                    {t('history.past.title')}
                                </button>
                                <button
                                    type="button"
                                    className="btn-ghost logging-touch-target"
                                    onClick={() => setOfferPastDoses(false)}
                                >
                                    {t('update.later')}
                                </button>
                            </div>
                        </section>
                    )}
                    {canPresentReminder && reminderTarget && (
                        <DoseReminderReview
                            key={reminderTarget.token}
                            match={resolveReminder(reminderTarget, mode, plan, events, currentTime.getTime())}
                            plan={plan}
                            saving={reminder.saveStatus === 'saving'}
                            failed={reminder.saveStatus === 'failed'}
                            onClose={closeReminder}
                            onConfirm={() => void confirmReminder()}
                        />
                    )}
                    {currentView !== 'home' && reminderTarget && (
                        <p role="status" className="px-4 py-2 text-sm text-muted">
                            {t('doseReminder.pending')}
                        </p>
                    )}
                    {['home', 'lab', 'lab-calibration', 'forecast'].includes(currentView) && (
                        <ModelStatus
                            status={currentView === 'home' ? (projectionStatus ?? modelStatus) : modelStatus}
                            onRetry={retryModel}
                        />
                    )}
                    <Suspense fallback={<PageLoading />}>
                        {currentView === 'home' && (
                            <Home
                                t={t}
                                currentLevel={currentLevel}
                                currentCPA={currentCPA}
                                currentT={currentT}
                                currentStatus={currentStatus}
                                events={events}
                                simulation={simulation}
                                simulationAhead={simulationAhead}
                                predictionE2={predictionE2}
                                showPrediction={showPrediction}
                                labResults={labResults}
                                onEditEvent={handleEditEvent}
                                calibrationFn={calibrationFn}
                                modelNowMs={modelNowMs}
                                modelStatus={modelStatus}
                                projectionStatus={projectionStatus}
                                modelSnapshot={modelSnapshot}
                                theme={theme}
                                onNavigateToHistory={openDoseEntry}
                                onNavigateToLab={() => {
                                    setIsQuickAddLabOpen(true);
                                    handleViewChange('lab');
                                }}
                                onNavigateToShare={() => handleViewChange('share')}
                                authToken={token}
                                onAuthRequired={() => requireSignIn('share', 'share')}
                                regimens={regimens}
                                plan={plan}
                                onLogPlanItem={(item, occurrence) => {
                                    void handleLogPlanItem(item, occurrence).catch(() => {
                                        if (hasCurrentRecords()) showDialog('alert', t('storage.save_failed'));
                                    });
                                }}
                                onSavePlanDose={(item, adjustment) => handleLogPlanItem(item, undefined, adjustment)}
                                onSkipPlanOccurrence={(item, occurrence, restore) =>
                                    void changePlanOccurrence(item.id, occurrence.slot, {
                                        kind: restore ? 'restore' : 'skip',
                                    })
                                }
                                undoableDoseIds={undoableDoseIds}
                                onUndoPlanLog={handleUndoPlanLog}
                                onNavigateToPlan={() => handleViewChange('plan')}
                                onNavigateToSupplies={() => handleViewChange('supplies')}
                                supplies={supplies}
                                nowH={nowH}
                                onNavigateToForecast={() => handleViewChange('forecast')}
                                supplyLeadDays={supplyLeadDays}
                                onNavigateToCommunityVote={() => openCommunityVote('home')}
                                onCommunityVoteSignIn={() => signInForCommunityVote('home')}
                            />
                        )}

                        {currentView === 'plan' && (
                            <Plan
                                onBack={() => handleViewChange('home')}
                                plan={plan}
                                onSave={savePlanItem}
                                onDelete={deletePlanItem}
                                events={events}
                                nowMs={currentTime.getTime()}
                            />
                        )}

                        {currentView === 'forecast' && (
                            <Forecast
                                onBack={() => handleViewChange('home')}
                                events={events}
                                weight={weight}
                                birthYear={modelBirthYear}
                                labResults={labResults}
                                calibration={reportModel?.calibration ?? calibration}
                                modelStatus={modelStatus}
                                pkParams={pkParams}
                                runForecast={runForecast}
                                calibrationMethod={calibrationMethod}
                                calibrationHistoryMode={calibrationHistoryMode}
                                regimens={regimens}
                                nowH={nowH}
                                onSaveTemplate={addTemplate}
                            />
                        )}

                        {currentView === 'share' && token && (
                            <ShareSettings
                                onBack={() => handleViewChange('home')}
                                authToken={token}
                                mode={mode}
                                events={events}
                                simulation={simulation}
                                calibrationFn={calibrationFn}
                            />
                        )}

                        {currentView === 'history' && (
                            <History
                                t={t}
                                isQuickAddOpen={isQuickAddOpen}
                                setIsQuickAddOpen={setIsQuickAddOpen}
                                doseTemplates={doseTemplates}
                                onUpdateEvent={updateEvent}
                                onDeleteEvent={deleteEvent}
                                onAddEvents={async (records, replacePreviousPatch) =>
                                    (await addEvents(records, replacePreviousPatch)) !== null
                                }
                                onDeleteEvents={deleteEvents}
                                onSaveTemplate={addTemplate}
                                onDeleteTemplate={deleteTemplate}
                                groupedEvents={groupedEvents}
                                events={events}
                                quickDoses={quickDoses}
                                onAddQuickDose={addQuickDose}
                                onDeleteQuickDose={deleteQuickDose}
                                onAddPastDoses={trigger => openPastDoses(trigger, 'history')}
                                openEditId={editFromOverview}
                                onOpenEditHandled={() => setEditFromOverview(null)}
                            />
                        )}

                        {currentView === 'lab' && (
                            <Lab
                                t={t}
                                isQuickAddLabOpen={isQuickAddLabOpen}
                                setIsQuickAddLabOpen={setIsQuickAddLabOpen}
                                labResults={labResults}
                                events={events}
                                simulation={simulation}
                                onSaveLabResult={saveLabResults}
                                onDeleteLabResult={deleteLabResult}
                                onClearLabResults={clearLabResults}
                                modelReady={modelStatus === 'ready'}
                                calibrationMethod={calibrationMethod}
                                calibration={calibration}
                                onOpenCalibrationSettings={() => handleViewChange('lab-calibration')}
                                lang={lang}
                            />
                        )}

                        {currentView === 'lab-calibration' && (
                            <CalibrationSettings
                                method={calibrationMethod}
                                setMethod={setCalibrationMethod}
                                historyMode={calibrationHistoryMode}
                                setHistoryMode={setCalibrationHistoryMode}
                                calibration={calibration}
                                onOpenGuide={() => handleViewChange('lab-calibration-guide')}
                                onBack={() => handleViewChange('lab')}
                            />
                        )}

                        {currentView === 'lab-calibration-guide' && (
                            <CalibrationGuide
                                runDemo={runDemo}
                                weight={weight}
                                onBack={() => handleViewChange('lab-calibration')}
                            />
                        )}

                        {currentView === 'settings' && (
                            <Settings
                                androidUpdates={androidUpdates}
                                doseReminders={doseReminders}
                                t={t}
                                lang={lang}
                                theme={theme}
                                languageOptions={languageOptions}
                                onClearAllEvents={clearAllEvents}
                                events={events}
                                showDialog={showDialog}
                                onNavigateToDisclaimer={() => handleViewChange('settings-disclaimer')}
                                onNavigateToHelp={id => {
                                    setHelpTopicId(id);
                                    handleViewChange('settings-help');
                                }}
                                onNavigateToOpSec={() => handleViewChange('settings-opsec')}
                                onShowIntro={() => {
                                    session.setOnboardingStep(0);
                                    setShowOnboarding(true);
                                }}
                                onNavigateToTransparency={() => handleViewChange('settings-transparency')}
                                onNavigateToCredits={() => handleViewChange('settings-credits')}
                                onNavigateToCommunity={() => openCommunityVote('settings')}
                                weight={weight}
                                birthYear={birthYear}
                                ageBeta={ageBeta}
                                setAgeBeta={setAgeBeta}
                                pkParams={pkParams}
                                onNavigateToPKParams={() => handleViewChange('pk-params')}
                                onNavigateToPKDemos={() => handleViewChange('settings-pk-viz')}
                                onNavigateToModelGuide={() => handleViewChange('settings-model')}
                                onNavigateToHRTMode={() => handleViewChange('settings-hrt-mode')}
                                onNavigateToLanguage={() => handleViewChange('settings-language')}
                                onNavigateToAppearance={() => handleViewChange('settings-appearance')}
                                onNavigateToWeight={() => handleViewChange('settings-weight')}
                                onNavigateToAge={() => handleViewChange('settings-age')}
                                onNavigateToExport={() => handleViewChange('settings-export')}
                                onNavigateToImport={() => handleViewChange('settings-import')}
                                autoSync={autoSync}
                                setAutoSync={setAutoSync}
                                isLoggedIn={!!user}
                                devMode={devMode}
                                setDevMode={setDevMode}
                                hideSiteLabel={hideSiteLabel}
                                setHideSiteLabel={setHideSiteLabel}
                                showPrediction={showPrediction}
                                setShowPrediction={setShowPrediction}
                                onNavigateToMilkTea={() => handleViewChange('settings-milk-tea')}
                                onNavigateToCatStates={() => handleViewChange('settings-cat-states')}
                                onNavigateToSimulator={() => handleViewChange('settings-simulator')}
                                isAdmin={!!user?.isAdmin}
                                onNavigateToAdmin={() => handleViewChange('admin')}
                                onNavigateToSupplies={() => handleViewChange('supplies')}
                                supplyCount={supplies.length}
                            />
                        )}

                        {currentView === 'settings-hrt-mode' && (
                            <HRTModeSettings onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-language' && (
                            <LanguageSettings
                                lang={lang}
                                setLang={setLang}
                                languageOptions={languageOptions}
                                onBack={() => handleViewChange('settings')}
                            />
                        )}

                        {currentView === 'settings-appearance' && (
                            <AppearanceSettings
                                theme={theme}
                                setTheme={setTheme}
                                palette={palette}
                                setPalette={setPalette}
                                reducedTransparency={reducedTransparency}
                                setReducedTransparency={setReducedTransparency}
                                onBack={() => handleViewChange('settings')}
                            />
                        )}

                        {currentView === 'settings-weight' && (
                            <WeightSettings
                                weight={weight}
                                onSave={setWeight}
                                onSaved={() => {
                                    if (isViewActive('settings-weight') && !hasPendingNavigation()) {
                                        handleViewChange('settings');
                                    }
                                }}
                                onBack={() => handleViewChange('settings')}
                            />
                        )}

                        {currentView === 'settings-age' && ageBeta && (
                            <AgeSettings
                                birthYear={birthYear}
                                onSave={setBirthYear}
                                onSaved={() => {
                                    if (isViewActive('settings-age') && !hasPendingNavigation()) {
                                        handleViewChange('settings');
                                    }
                                }}
                                onBack={() => handleViewChange('settings')}
                            />
                        )}

                        {currentView === 'settings-export' && (
                            <ExportSettings
                                key={scope}
                                readOtherMode={readOtherReportMode}
                                reportNow={currentTime}
                                estimate={reportEstimate}
                                estimateStatus={modelStatus}
                                onRetryEstimate={retryModel}
                                events={events}
                                labResults={labResults}
                                weight={weight}
                                onExport={handleExportConfirm}
                                exportSession={runtime.backend === 'offline' ? session.offlineExport : undefined}
                                onQuickExport={handleQuickExport}
                                onExportCompleteBackup={handleCompleteBackupExport}
                                onExportProtectedCompleteBackup={
                                    runtime.backend === 'offline' ? handleProtectedCompleteBackupExport : undefined
                                }
                                onBack={() => handleViewChange('settings')}
                            />
                        )}

                        {currentView === 'settings-import' && (
                            <ImportSettings
                                onRecords={confirmImport}
                                onMerge={confirmCompleteBackupImport}
                                onReplace={confirmCompleteBackupReplace}
                                onBack={() => handleViewChange('settings')}
                                onNavigateToExport={() => handleViewChange('settings-export')}
                            />
                        )}

                        {currentView === 'account' && (
                            <Account
                                t={t}
                                user={user}
                                token={token}
                                onLogout={logout}
                                onCloudSave={handleCloudSave}
                                onCloudLoad={handleCloudLoad}
                                onCloudMerge={handleCloudMerge}
                                localData={{ events, labResults, doseTemplates, weight }}
                                onNavigate={v => handleViewChange(v as ViewKey)}
                                twoFAEnabled={twoFAEnabled}
                                onTwoFAStatusChange={setTwoFAEnabled}
                                syncStatus={syncState.status}
                                syncErrorCode={syncState.errorCode}
                                lastSyncedAt={syncState.lastSyncedAt}
                                signInReason={signInReason}
                            />
                        )}

                        {currentView === 'sessions' && token && (
                            <SessionsPage token={token} onBack={() => handleViewChange('account')} />
                        )}

                        {currentView === 'hrt-security' && token && (
                            <HrtSecurityPage token={token} onBack={() => handleViewChange('account')} />
                        )}

                        {currentView === 'f2f' && token && (
                            <F2fPage token={token} onBack={() => handleViewChange('account')} />
                        )}

                        {currentView === 'two-factor' && token && (
                            <TwoFactorPage
                                token={token}
                                enabled={twoFAEnabled}
                                onStatusChange={setTwoFAEnabled}
                                onBack={() => handleViewChange('account')}
                            />
                        )}

                        {currentView === 'change-password' && token && (
                            <ChangePasswordPage onBack={() => handleViewChange('account')} />
                        )}

                        {currentView === 'delete-account' && token && (
                            <DeleteAccountPage onBack={() => handleViewChange('account')} />
                        )}

                        {currentView === 'edit-profile' && token && (
                            <EditProfilePage onBack={() => handleViewChange('account')} />
                        )}

                        {currentView === 'edit-avatar' && user && token && (
                            <EditAvatarPage
                                username={user.username}
                                token={token}
                                onBack={() => handleViewChange('account')}
                            />
                        )}

                        {currentView === 'settings-transparency' && (
                            <TransparencySettings onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-credits' && <Credits onBack={() => handleViewChange('settings')} />}

                        {currentView === 'settings-community' && (
                            <CommunityVote
                                onBack={() => handleViewChange(communityVoteReturn)}
                                onSignIn={() => signInForCommunityVote(communityVoteReturn)}
                            />
                        )}

                        {currentView === 'settings-opsec' && <OpSec onBack={() => handleViewChange('settings')} />}

                        {currentView === 'settings-pk-viz' && (
                            <PKDemos runDemo={runDemo} onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-model' && (
                            <ModelGuide runDemo={runDemo} weight={weight} onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-disclaimer' && (
                            <Disclaimer onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-help' && helpTopic && (
                            <Help category={helpTopic} onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-milk-tea' && devMode && (
                            <MilkTeaEasterEgg onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-cat-states' && devMode && (
                            <CatStates onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'settings-simulator' && devMode && (
                            <Simulator onBack={() => handleViewChange('settings')} />
                        )}

                        {currentView === 'supplies' && (
                            <Supplies
                                onBack={() => handleViewChange('settings')}
                                supplies={supplies}
                                onSave={saveSupply}
                                onDelete={deleteSupply}
                                leadDays={supplyLeadDays}
                                onLeadDaysChange={setSupplyLeadDays}
                                events={events}
                                regimens={regimens}
                                nowH={nowH}
                            />
                        )}

                        {currentView === 'pk-params' && (
                            <PKParamsPage
                                pkParams={pkParams}
                                onSave={setPkParams}
                                onReset={clearPkParams}
                                onBack={() => handleViewChange('settings')}
                            />
                        )}

                        {currentView === 'admin' && user?.isAdmin && (
                            <Admin onBack={() => handleViewChange('settings')} />
                        )}
                    </Suspense>
                </main>

                {/* The bottom bar on a phone (components/BottomNav.tsx). Mobile
                    reaches admin from Settings, so there the settings tab is
                    the one that reads as current. The funding vote keeps its
                    page under Settings too, so it never adds a sixth tab. */}
                <BottomNav
                    tabs={navItems.filter(item => item.id !== 'admin' && item.id !== 'settings-community')}
                    activeTab={currentView === 'admin' ? 'settings' : currentTab}
                    onSelect={id => handleTabSelect(id as ViewKey)}
                    pageKey={currentView}
                    onQuickLog={openQuickLog}
                    quickLogLabel={t('quick_log.aria')}
                />
                {isQuickLogSheetOpen && (
                    <QuickLogSheet
                        onClose={() => setDoseSheet(null)}
                        returnFocusTo={quickLogTriggerRef.current}
                        onSave={async (ev, replacePreviousPatch) => {
                            if (!hasCurrentRecords()) return false;
                            return (await addEvents([ev], replacePreviousPatch)) !== null;
                        }}
                        templates={doseTemplates}
                        onSaveTemplate={addTemplate}
                        onDeleteTemplate={deleteTemplate}
                        quickDoses={quickDoses}
                        onAddQuickDose={addQuickDose}
                        onDeleteQuickDose={deleteQuickDose}
                        events={events}
                        pastDoseActions={historicalDoseActions}
                        startsWithPastDoses={doseSheet !== 'quick'}
                        onOpenPastDoseHistory={() => {
                            setDoseSheet(null);
                            if (doseSheet === 'history' || !isViewActive('history')) setIsQuickAddOpen(false);
                            handleViewChange('history');
                        }}
                    >
                        <StorageStatus />
                        {shortcutFeedback}
                    </QuickLogSheet>
                )}
            </div>
        </div>
    );
};

const getShareRoute = (): { isShareRoute: boolean; token: string | null; shareKey: string | null } => {
    if (!getCapabilities().remoteBackend || !/^\/share\/?$/.test(window.location.pathname)) {
        return { isShareRoute: false, token: null, shareKey: null };
    }

    // `#<token>.<key>`: the token finds the link on the server, the key
    // decrypts it and never leaves this page. Links made before share
    // encryption have a token only.
    const fragment = window.location.hash.slice(1).replace(/^\/+/, '').split(/[/?]/, 1)[0];
    const { token, key } = parseShareFragment(fragment);

    return { isShareRoute: true, token, shareKey: key };
};

const App = () => {
    const [session] = useState(() => new UiSession());
    const { controller } = useApplicationRuntime();
    useLayoutEffect(() => {
        // Observe scope changes while RecordBoundary has AppContent unmounted.
        const syncScope = () => {
            const state = controller.getState();
            session.reminderReview.setScope(state.status === 'idle' ? undefined : state.scope);
        };
        syncScope();
        return controller.subscribe(syncScope);
    }, [controller, session]);
    const [shareRoute, setShareRoute] = useState(getShareRoute);
    useEffect(() => {
        const updateRoute = () => setShareRoute(getShareRoute());
        window.addEventListener('hashchange', updateRoute);
        window.addEventListener('popstate', updateRoute);
        return () => {
            window.removeEventListener('hashchange', updateRoute);
            window.removeEventListener('popstate', updateRoute);
        };
    }, []);
    return (
        <LanguageProvider>
            <HRTModeProvider>
                {shareRoute.isShareRoute ? (
                    <ErrorBoundary>
                        <PublicShare token={shareRoute.token} shareKey={shareRoute.shareKey} />
                    </ErrorBoundary>
                ) : (
                    <DialogProvider>
                        <AuthProvider>
                            <PixelCatProvider>
                                <ErrorBoundary>
                                    <RecordBoundary>
                                        <AppContent session={session} />
                                    </RecordBoundary>
                                </ErrorBoundary>
                            </PixelCatProvider>
                        </AuthProvider>
                    </DialogProvider>
                )}
            </HRTModeProvider>
        </LanguageProvider>
    );
};

export default App;
