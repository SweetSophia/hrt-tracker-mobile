import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useTranslation } from '../contexts/LanguageContext';
import { useDialog } from '../contexts/DialogContext';
import CustomSelect from './CustomSelect';
import Segmented from './Segmented';
import DateTimePicker from './DateTimePicker';
import {
    Route,
    Ester,
    ExtraKey,
    DoseEvent,
    SL_TIER_ORDER,
    SublingualTierParams,
    getBioavailabilityMultiplier,
    getToE2Factor,
    getDoseAdvisory,
    isEstradiolEster,
    sublingualThetaFromHold as thetaFromHold,
    sublingualHoldFromTheta as holdFromTheta,
} from '../../logic';
import { INJECTABLE_TESTOSTERONE_ESTERS } from '../domain/constants';
import { Save, Trash, Info, Bookmark, BookmarkPlus, Close, Check, Warning, External, Busy } from './icons';
import { DoseAdvisoryLine } from './DoseAdvisory';
import { LOCALE_MAP } from '../utils/helpers';
import { doseOf, drugLabel, productNames } from '../utils/regimenText';
import InjectionFields from './dose_form/InjectionFields';
import OralFields from './dose_form/OralFields';
import SublingualFields from './dose_form/SublingualFields';
import GelFields from './dose_form/GelFields';
import PatchFields from './dose_form/PatchFields';
import PatchReplacementSwitch from './PatchReplacementSwitch';
import QuickDoseButtons, { QuickDose } from './dose_form/QuickDoseButtons';
import { refusedFieldProps, type DoseErrorField } from './dose_form/refusedField';
import { useHRTMode } from '../contexts/HRTModeContext';

import { useEscapeLayer, SelectChevron } from './CustomSelect';
import GuideFold from './dose_form/GuideFold';
import Tick from './Tick';
import { cleanDoseMG } from '../utils/cleanDose';
import { isIndividuallyLoggedDose } from '../utils/doseEventSelectors';
import {
    formatRecordDecimal,
    formatRecordSummary,
    parseRecordDecimal,
    recordDecimalValue,
} from '../utils/recordDecimal';
import { inertWhen } from '../utils/inert';

export interface DoseTemplate {
    id: string;
    name: string;
    route: Route;
    ester: Ester;
    doseMG: number;
    extras: Partial<Record<ExtraKey, number>>;
    createdAt: number;
}

type DoseIssue = { field: DoseErrorField; message: string };
type PrefilledDose = Pick<DoseEvent, 'route' | 'ester'> & Partial<Pick<DoseEvent, 'doseMG' | 'extras'>>;

type DoseLevelKey = 'low' | 'medium' | 'high' | 'very_high' | 'above';

type DoseGuideConfig = {
    unitKey: 'mg_day' | 'ug_day' | 'mg_week';
    thresholds: [number, number, number, number];
    requiresRate?: boolean;
};

const DOSE_GUIDE_CONFIG: Partial<Record<Route, DoseGuideConfig>> = {
    [Route.oral]: { unitKey: 'mg_day', thresholds: [2, 4, 8, 12] },
    [Route.sublingual]: { unitKey: 'mg_day', thresholds: [1, 2, 4, 6] },
    [Route.patchApply]: { unitKey: 'ug_day', thresholds: [100, 200, 400, 600], requiresRate: true },
    [Route.gel]: { unitKey: 'mg_day', thresholds: [1.5, 3, 6, 9] },
};

const LEVEL_BADGE_STYLES: Record<DoseLevelKey, string> = {
    low: 'text-[var(--status-positive)]',
    medium: 'text-[var(--status-info)]',
    high: 'text-[var(--warning)]',
    very_high: 'text-[var(--danger)]',
    above: 'text-[var(--danger)]',
};

const formatGuideNumber = (val: number, locale: string) => {
    if (Number.isInteger(val)) return val.toString();
    const rounded = val < 1 ? val.toFixed(2) : val.toFixed(1);
    return formatRecordSummary(rounded.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1'), locale);
};

interface DoseFormProps {
    eventToEdit: DoseEvent | null;
    onSave: (event: DoseEvent, replacePreviousPatch?: boolean) => Promise<boolean>;
    onCancel: () => void;
    onDelete: (id: string) => Promise<boolean>;
    templates: DoseTemplate[];
    onSaveTemplate: (template: DoseTemplate) => Promise<boolean>;
    onDeleteTemplate: (id: string) => Promise<boolean>;
    isInline?: boolean;
    hideHeader?: boolean;
    onDraftPresenceChange?: (hasDraft: boolean) => void;
    saveBlockedReason?: string;
    quickDoses?: QuickDose[];
    onAddQuickDose?: (dose: QuickDose) => Promise<boolean>;
    onDeleteQuickDose?: (id: string) => Promise<boolean>;
    onAddPastDoses?: (trigger: HTMLButtonElement) => void;
    /** Collect a medication and dose for a period. The wizard supplies its dates. */
    historyMedication?: boolean;
    /** Existing doses: a new dose starts on the route and drug of the last
     *  one, and recent use shows whether it is already running high. */
    events?: DoseEvent[];
}

// Three decimal places for converted values and abbreviated dose summaries.
const trimDose = (mg: number) => mg.toFixed(3).replace(/\.?0+$/, '');

// The route menu in a fixed order, the most used first. The Route enum's own
// order is what's stored and stays as it is. A route this list doesn't know
// yet still shows, at the end.
const ROUTE_MENU_ORDER = [
    Route.injection,
    Route.oral,
    Route.sublingual,
    Route.gel,
    Route.patchApply,
    Route.patchRemove,
];
const menuRoutes = (isTransmasc: boolean): Route[] => {
    const all = [...ROUTE_MENU_ORDER, ...Object.values(Route).filter(r => !ROUTE_MENU_ORDER.includes(r))];
    if (!isTransmasc) return all;
    // Transmasc: no oral/sublingual; no patches (T patches are uncommon and
    // not realistically modeled with the current µg/day scheme).
    return all.filter(
        r => r !== Route.oral && r !== Route.sublingual && r !== Route.patchApply && r !== Route.patchRemove,
    );
};

const DoseForm: React.FC<DoseFormProps> = ({
    eventToEdit,
    onSave,
    onCancel,
    onDelete,
    templates = [],
    onSaveTemplate,
    onDeleteTemplate,
    isInline = false,
    hideHeader = false,
    onDraftPresenceChange,
    saveBlockedReason,
    quickDoses,
    onAddQuickDose,
    onDeleteQuickDose,
    onAddPastDoses,
    historyMedication = false,
    events = [],
}) => {
    const { t, lang } = useTranslation();
    const locale = LOCALE_MAP[lang] ?? 'en-US';
    const formatAmount = (value: number) => formatRecordDecimal(value, locale);
    const formatMirror = (value: number) => formatAmount(Number(trimDose(value)));
    const { showDialog } = useDialog();
    const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
    // The Time row and the picker under it. Escape folds the picker away,
    // and focus on one of its fields would go down with it, dropped on the
    // page (in the Edit Dose modal, the next Tab started behind the modal),
    // so it is handed back to the Time row.
    const timeRowRef = useRef<HTMLDivElement>(null);
    const timeButtonRef = useRef<HTMLButtonElement>(null);
    const closeDatePicker = () => {
        if (timeRowRef.current?.contains(document.activeElement)) timeButtonRef.current?.focus();
        setIsDatePickerOpen(false);
    };
    const isInitializingRef = useRef(false);
    const [showTemplateMenu, setShowTemplateMenu] = useState(false);
    const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
    const [templateName, setTemplateName] = useState('');
    // Likewise for the template menu: closing it, by Escape, by choosing a
    // row or by deleting one (the dialog hands focus back to the row's delete
    // button first), takes focus from the row to the Load Template button.
    const templateMenuRef = useRef<HTMLDivElement>(null);
    const loadTemplateButtonRef = useRef<HTMLButtonElement>(null);
    const closeTemplateMenu = () => {
        if (templateMenuRef.current?.contains(document.activeElement)) loadTemplateButtonRef.current?.focus();
        setShowTemplateMenu(false);
    };
    useEscapeLayer(closeTemplateMenu, showTemplateMenu);
    // The name field and the bookmark button take turns in one spot, and the
    // hidden one is inert, so focus moves across with each swap instead of
    // being dropped on the page.
    const templateInputRef = useRef<HTMLInputElement>(null);
    const templateButtonRef = useRef<HTMLButtonElement>(null);
    const templateInputWasOpenRef = useRef(false);
    useEffect(() => {
        if (showSaveTemplateInput) templateInputRef.current?.focus();
        else if (templateInputWasOpenRef.current) templateButtonRef.current?.focus();
        templateInputWasOpenRef.current = showSaveTemplateInput;
    }, [showSaveTemplateInput]);

    // Form State
    // A blank selection follows the clock until the user picks a specific time or saves.
    const [selectedTimeH, setSelectedTimeH] = useState<number | null>(eventToEdit?.timeH ?? null);
    const { isTransmasc } = useHRTMode();
    const [route, setRoute] = useState<Route>(Route.injection);
    const [ester, setEster] = useState<Ester>(isTransmasc ? Ester.TC : Ester.EV);
    // Keep an imported drug available on its original route. A record or
    // template can also supply model parameters that the form doesn't edit.
    const [prefilledDose, setPrefilledDose] = useState<PrefilledDose | null>(null);

    const [rawDose, setRawDose] = useState('');
    const [e2Dose, setE2Dose] = useState('');

    const [pelletMode, setPelletMode] = useState<'dose' | 'rate'>('rate');
    const [patchMode, setPatchMode] = useState<'dose' | 'rate'>('rate');
    const [patchRate, setPatchRate] = useState('');
    const [patchWearDays, setPatchWearDays] = useState('');
    const [replacePreviousPatch, setReplacePreviousPatch] = useState(false);

    const [gelSite, setGelSite] = useState(0); // Index in GEL_SITE_ORDER

    const [slTier, setSlTier] = useState(2);
    const [useCustomTheta, setUseCustomTheta] = useState(false);
    const [customHoldInput, setCustomHoldInput] = useState<string>('10');
    const [customHoldValue, setCustomHoldValue] = useState<number>(10);
    const [savedCustomHold, setSavedCustomHold] = useState<{ minutes: number; theta: number } | null>(null);
    const [lastEditedField, setLastEditedField] = useState<'raw' | 'bio'>('bio');
    const [draftInitialization, setDraftInitialization] = useState(0);
    const [hasPendingTimeDraft, setHasPendingTimeDraft] = useState(false);
    const initialDraft = useRef<{ initialization: number; values: string } | null>(null);

    // The displayed hold can be rounded or capped, so keep its stored fraction while it is unchanged.
    const thetaForCustomHold = useCallback(
        (minutes: number) => (savedCustomHold?.minutes === minutes ? savedCustomHold.theta : thetaFromHold(minutes)),
        [savedCustomHold],
    );

    const slExtras = useMemo(() => {
        if (route !== Route.sublingual) return null;
        if (useCustomTheta) {
            return { [ExtraKey.sublingualTheta]: thetaForCustomHold(customHoldValue) };
        }
        return { [ExtraKey.sublingualTier]: slTier };
    }, [route, useCustomTheta, customHoldValue, slTier, thetaForCustomHold]);

    const bioMultiplier = useMemo(() => {
        const extrasForCalc: Record<string, unknown> = slExtras ?? {};
        if (route === Route.gel) {
            extrasForCalc[ExtraKey.gelSite] = gelSite;
        }
        return getBioavailabilityMultiplier(route, ester, extrasForCalc);
    }, [route, ester, slExtras, gelSite]);

    const applySublingualExtras = (extras: DoseEvent['extras'] = {}) => {
        const tier = extras[ExtraKey.sublingualTier];
        const theta = extras[ExtraKey.sublingualTheta];
        const storedTheta = typeof theta === 'number' && Number.isFinite(theta) ? theta : undefined;
        const custom = storedTheta !== undefined || (theta !== undefined && tier === undefined);
        const tierIndex = tier ?? 2;
        const tierKey = SL_TIER_ORDER[tierIndex] ?? 'standard';
        const hold = custom
            ? Math.max(1, Math.min(60, holdFromTheta(storedTheta ?? 0.11)))
            : (SublingualTierParams[tierKey]?.hold ?? 10);

        setSlTier(tierIndex);
        setUseCustomTheta(custom);
        setCustomHoldValue(hold);
        setCustomHoldInput(formatAmount(hold));
        setSavedCustomHold(storedTheta === undefined ? null : { minutes: hold, theta: storedTheta });
    };

    // Puts a saved dose back into the form: a template, or for a new dose the
    // last one taken. withAmount: false keeps the route, drug and how it was
    // taken (hold time, gel site, wear time) but leaves the amount empty.
    const fillFrom = (preset: Pick<DoseTemplate, 'route' | 'ester' | 'doseMG' | 'extras'>, withAmount: boolean) => {
        setReplacePreviousPatch(false);
        setPelletMode('rate');
        setRoute(preset.route);
        setEster(preset.ester);
        setPrefilledDose(withAmount ? preset : { route: preset.route, ester: preset.ester });

        if (withAmount) {
            setRawDose(formatAmount(preset.doseMG));
            // Saved doses are in raw-ester mg, so mark the raw field as the
            // source of truth — otherwise handleSave would re-derive the dose from
            // the rounded E2-equivalent string and drift it (12.5 → 12.499934).
            setLastEditedField(preset.ester === Ester.E2 ? 'bio' : 'raw');

            const factor = getToE2Factor(preset.ester) || 1;
            const e2Val = preset.doseMG * factor;
            setE2Dose(preset.ester === Ester.E2 ? formatAmount(preset.doseMG) : formatMirror(e2Val));

            // A patch saved by its total dose has no rate: open it in that mode,
            // or the dose would sit behind the empty rate field.
            if (preset.route === Route.patchApply) {
                const rate = preset.extras[ExtraKey.releaseRateUGPerDay];
                setPatchMode(rate ? 'rate' : 'dose');
                if (rate) setPatchRate(formatAmount(rate));
            }
        }
        if (preset.route === Route.patchApply) {
            const wearH = preset.extras[ExtraKey.patchWearH];
            setPatchWearDays(
                typeof wearH === 'number' && Number.isFinite(wearH) && wearH > 0 ? formatAmount(wearH / 24) : '',
            );
        }

        applySublingualExtras(preset.route === Route.sublingual ? preset.extras : undefined);

        if (preset.route === Route.gel && preset.extras[ExtraKey.gelSite] !== undefined) {
            setGelSite(preset.extras[ExtraKey.gelSite]);
        }
    };

    // Key on the edited record's values rather than object identity so unrelated
    // snapshot refreshes (e.g. saving a separate Quick Log dose) do not reset
    // an open draft, while real changes to this record still reinitialize it.
    const eventEditKey = eventToEdit
        ? JSON.stringify([
              eventToEdit.id,
              eventToEdit.timeH,
              eventToEdit.route,
              eventToEdit.ester,
              eventToEdit.doseMG,
              Object.entries(eventToEdit.extras).sort(([a], [b]) => a.localeCompare(b)),
          ])
        : null;

    // Prefill when the edited record changes and keep an open draft through language changes.
    useEffect(() => {
        isInitializingRef.current = true;
        setPelletMode('rate');
        if (eventToEdit) {
            setSelectedTimeH(eventToEdit.timeH);
            setRoute(eventToEdit.route);
            setEster(eventToEdit.ester);
            setPrefilledDose(eventToEdit);

            if (eventToEdit.route === Route.patchApply && eventToEdit.extras[ExtraKey.releaseRateUGPerDay]) {
                setPatchMode('rate');
                setPatchRate(formatAmount(eventToEdit.extras[ExtraKey.releaseRateUGPerDay]));
                setE2Dose('');
                setRawDose('');
            } else {
                setPatchMode('dose');
                const factor = getToE2Factor(eventToEdit.ester);
                const e2Val = eventToEdit.doseMG * factor;
                setE2Dose(eventToEdit.ester === Ester.E2 ? formatAmount(eventToEdit.doseMG) : formatMirror(e2Val));

                setRawDose(formatAmount(eventToEdit.doseMG));
                setLastEditedField(eventToEdit.ester === Ester.E2 ? 'bio' : 'raw');
            }

            applySublingualExtras(eventToEdit.route === Route.sublingual ? eventToEdit.extras : undefined);

            if (eventToEdit.route === Route.gel) {
                setGelSite(eventToEdit.extras[ExtraKey.gelSite] ?? 0);
            } else {
                setGelSite(0);
            }

            const wearH = eventToEdit.extras[ExtraKey.patchWearH];
            if (
                eventToEdit.route === Route.patchApply &&
                typeof wearH === 'number' &&
                Number.isFinite(wearH) &&
                wearH > 0
            ) {
                setPatchWearDays(formatAmount(wearH / 24));
            } else {
                setPatchWearDays('');
            }
        } else {
            setSelectedTimeH(null);
            setRoute(isTransmasc ? Route.injection : Route.sublingual);
            setEster(isTransmasc ? Ester.TC : Ester.EV);
            setPrefilledDose(null);
            setRawDose('');
            setE2Dose('');
            setPatchMode('rate');
            setPatchRate('');
            setPatchWearDays('');
            setGelSite(0);
            setLastEditedField('bio');

            // Most people log the same thing again, so a new dose starts on the
            // route and drug of the last one taken rather than on one fixed
            // pair. Not its amount: that stays a deliberate entry, which a tap
            // on a quick dose fills. A patch removal names no drug, and a
            // route this mode doesn't offer can't be chosen, so both are
            // passed over.
            const nowH = Date.now() / 3600000;
            const routes = menuRoutes(isTransmasc);
            const last = events.reduce<DoseEvent | null>(
                (best, ev) =>
                    isIndividuallyLoggedDose(ev) &&
                    ev.timeH <= nowH &&
                    ev.route !== Route.patchRemove &&
                    routes.includes(ev.route) &&
                    (!best || ev.timeH > best.timeH)
                        ? ev
                        : best,
                null,
            );
            if (last) fillFrom(last, false);
            else applySublingualExtras();
        }

        if (onDraftPresenceChange) setDraftInitialization(value => value + 1);
        // Use timeout to allow state to settle
        const timer = setTimeout(() => {
            isInitializingRef.current = false;
        }, 0);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [eventEditKey]); // Removed isOpen dependency as component mounts only when needed

    const injectionFields =
        route === Route.injection ||
        (route === Route.sc && isTransmasc && INJECTABLE_TESTOSTERONE_ESTERS.includes(ester));
    const rawDoseOnly = route === Route.nasal || route === Route.pellet || (route === Route.sc && !injectionFields);

    const handleRawChange = (val: string) => {
        setRawDose(val);
        setLastEditedField('raw');
        const v = recordDecimalValue(val, locale);
        if (Number.isFinite(v)) {
            const factor = getToE2Factor(ester) || 1;
            const e2Equivalent = v * factor;
            setE2Dose(ester === Ester.E2 ? formatAmount(v) : formatMirror(e2Equivalent));
        } else {
            setE2Dose('');
        }
    };

    const handleE2Change = (val: string) => {
        setE2Dose(val);
        setLastEditedField('bio');
        const v = recordDecimalValue(val, locale);
        if (Number.isFinite(v)) {
            const factor = getToE2Factor(ester) || 1;
            const rawValue = v / factor;
            // A raw-only route saves this field, so keep the full conversion.
            setRawDose(ester === Ester.E2 || rawDoseOnly ? formatAmount(rawValue) : formatMirror(rawValue));
        } else {
            setRawDose('');
        }
    };

    useEffect(() => {
        if (isInitializingRef.current || lastEditedField !== 'raw' || !rawDose) return;
        handleRawChange(rawDose);
    }, [bioMultiplier, ester, route]);

    useEffect(() => {
        if (isInitializingRef.current || lastEditedField !== 'bio' || !e2Dose) return;
        handleE2Change(e2Dose);
    }, [bioMultiplier, ester, rawDoseOnly, route]);

    const [isSaving, setIsSaving] = useState(false);
    const isSavingRef = useRef(false);
    useNativeBackOwner(() => {
        if (!isSavingRef.current) onCancel();
    });

    const prefilledDrug = prefilledDose?.route === route && prefilledDose.ester === ester ? prefilledDose : null;
    const pelletRate = prefilledDrug?.extras?.[ExtraKey.releaseRateUGPerDay] ?? 0;
    const hasPelletRate = route === Route.pellet && Number.isFinite(pelletRate) && pelletRate > 0;
    const pelletByRate = hasPelletRate && pelletMode === 'rate';
    const patchByRate = route === Route.patchApply && patchMode === 'rate';
    const useRawAmount = rawDoseOnly || route === Route.patchApply || (ester !== Ester.E2 && lastEditedField === 'raw');
    const amount = pelletByRate
        ? { kind: 'number' as const, value: pelletRate }
        : parseRecordDecimal(patchByRate ? patchRate : useRawAmount ? rawDose : e2Dose, locale);
    // An empty pair starts with the raw field when it is available. For typed text,
    // target the field that supplied the amount.
    const amountField: DoseErrorField = patchByRate
        ? 'patchRate'
        : route !== Route.gel && (useRawAmount || (amount.kind === 'empty' && ester !== Ester.E2))
          ? 'raw'
          : 'equivalent';
    const amountValue = amount.kind === 'number' ? amount.value : 0;
    const factor = getToE2Factor(ester) || 1;
    const doseMG = pelletByRate
        ? (prefilledDrug?.doseMG ?? 0)
        : route === Route.patchRemove || patchByRate
          ? 0
          : useRawAmount || ester === Ester.E2
            ? amountValue
            : amountValue / factor;
    // Keep the original precision when the canonical amount is unchanged.
    const unchangedAmount = amount.kind === 'number' && doseMG === prefilledDrug?.doseMG;
    const savedDoseMG = unchangedAmount ? doseMG : cleanDoseMG(doseMG);
    const patchWear = parseRecordDecimal(patchWearDays, locale);
    const patchWearH = patchWear.kind === 'number' && patchWear.value > 0 ? patchWear.value * 24 : 0;
    const customHold = parseRecordDecimal(customHoldInput, locale);
    const hasCustomHold = route === Route.sublingual && useCustomTheta;
    // Include the other amount field, retained patch values, and edits made
    // before entering any amount. Prefilled values are the baseline.
    const draftValues = onDraftPresenceChange
        ? JSON.stringify([
              selectedTimeH,
              route,
              ester,
              rawDose,
              e2Dose,
              pelletMode,
              patchMode,
              patchRate,
              patchWearDays,
              replacePreviousPatch,
              gelSite,
              slTier,
              useCustomTheta,
              customHoldInput,
              templateName,
          ])
        : null;
    useLayoutEffect(() => {
        if (draftValues === null) return;
        if (initialDraft.current?.initialization !== draftInitialization) {
            initialDraft.current = { initialization: draftInitialization, values: draftValues };
        }
        onDraftPresenceChange?.(hasPendingTimeDraft || draftValues !== initialDraft.current.values);
    }, [draftInitialization, draftValues, hasPendingTimeDraft, onDraftPresenceChange]);
    const malformedField: DoseErrorField | null =
        (route !== Route.patchRemove && amount.kind === 'invalid') || !Number.isFinite(savedDoseMG)
            ? amountField
            : route === Route.patchApply && (patchWear.kind === 'invalid' || !Number.isFinite(patchWearH))
              ? 'patchWear'
              : hasCustomHold && customHold.kind === 'invalid'
                ? 'hold'
                : null;
    const unfinishedField: DoseErrorField | null =
        route !== Route.patchRemove && amount.kind === 'incomplete'
            ? amountField
            : route === Route.patchApply && patchWear.kind === 'incomplete'
              ? 'patchWear'
              : hasCustomHold && customHold.kind === 'incomplete'
                ? 'hold'
                : null;

    // A format error is visible while editing. Submit errors go away when
    // the values they were about change.
    const decimalError = t('error.decimalFormat').replace('{example}', formatAmount(1.5));
    const valuesKey = [
        locale,
        route,
        ester,
        pelletMode,
        patchMode,
        rawDose,
        e2Dose,
        patchRate,
        patchWearDays,
        useCustomTheta,
        customHoldInput,
    ].join('|');
    const [doseError, setDoseError] = useState<(DoseIssue & { key: string }) | null>(null);
    const shownIssue = malformedField
        ? { field: malformedField, message: decimalError }
        : doseError?.key === valuesKey
          ? doseError
          : null;

    const validateDose = (allowEmptyAmount: boolean): DoseIssue | null => {
        const decimalField = malformedField ?? unfinishedField;
        if (decimalField) return { field: decimalField, message: decimalError };
        if (hasCustomHold && (customHold.kind !== 'number' || customHold.value < 1))
            return { field: 'hold', message: t('error.slHoldMinOne') };
        if (route === Route.patchRemove || pelletByRate || (allowEmptyAmount && amountValue === 0)) return null;
        if (amount.kind === 'empty') return { field: amountField, message: t('modal.dose.dose_required') };
        return (patchByRate ? amountValue : doseMG) > 0
            ? null
            : { field: amountField, message: t('error.nonPositive') };
    };

    const doseExtras = (): DoseEvent['extras'] => {
        if ((rawDoseOnly || route === Route.sc) && prefilledDrug) {
            const extras = { ...prefilledDrug.extras };
            // Selecting total dose replaces a pellet's rate even if its mass matches the saved mass.
            if (!unchangedAmount || (hasPelletRate && !pelletByRate)) {
                delete extras[ExtraKey.releaseRateUGPerDay];
            }
            return extras;
        }
        const extras: DoseEvent['extras'] = slExtras ? { ...slExtras } : {};
        if (patchByRate) extras[ExtraKey.releaseRateUGPerDay] = amountValue;
        if (route === Route.patchApply && patchWearH > 0) extras[ExtraKey.patchWearH] = patchWearH;
        if (route === Route.gel) extras[ExtraKey.gelSite] = gelSite;
        return extras;
    };

    const rawDoseId = React.useId();
    const doseErrorId = React.useId();
    const saveBlockedReasonId = React.useId();
    const fieldsRef = useRef<HTMLDivElement>(null);
    // Put the cursor in the field to fix.
    useEffect(() => {
        if (!doseError) return;
        const box = fieldsRef.current;
        const field =
            box?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? box?.querySelector<HTMLElement>('input');
        field?.focus();
    }, [doseError]);

    // A template saved or loaded is confirmed by the drawn tick taking the
    // bookmark's place for a moment, instead of a dialog to dismiss.
    const [templateTick, setTemplateTick] = useState<'saved' | 'loaded' | null>(null);
    useEffect(() => {
        if (!templateTick) return;
        const timer = window.setTimeout(() => setTemplateTick(null), 1200);
        return () => window.clearTimeout(timer);
    }, [templateTick]);

    const handleSaveAsTemplate = async () => {
        if (!templateName.trim()) {
            showDialog('alert', t('template.name_required'));
            return;
        }

        const error = validateDose(true);
        if (error) {
            setDoseError({ ...error, key: valuesKey });
            return;
        }
        const template: DoseTemplate = {
            id: uuidv4(),
            name: templateName.trim(),
            route,
            ester,
            doseMG: savedDoseMG,
            extras: doseExtras(),
            createdAt: Date.now(),
        };

        if (!(await onSaveTemplate(template))) return;
        setShowSaveTemplateInput(false);
        setTemplateName('');
        setTemplateTick('saved');
    };

    const handleLoadTemplate = (template: DoseTemplate) => {
        fillFrom(template, true);
        setShowTemplateMenu(false);
        setTemplateTick('loaded');
    };

    const handleSave = async () => {
        // Ref latch, not state: setIsSaving(true/false) within one synchronous
        // handler nets out to no visible change, so the disabled prop never
        // engaged and a double-click/double-tap could add the dose twice
        // (each click mints a fresh uuid in add mode).
        if (isSavingRef.current || saveBlockedReason) return;
        isSavingRef.current = true;
        setIsSaving(true);
        const rearm = () => {
            isSavingRef.current = false;
            setIsSaving(false);
        };
        const error = validateDose(false);
        if (error) {
            setDoseError({ ...error, key: valuesKey });
            rearm();
            return;
        }

        const newEvent: DoseEvent = {
            id: eventToEdit?.id || uuidv4(),
            route,
            ester:
                !prefilledDrug && (route === Route.patchRemove || route === Route.patchApply || route === Route.gel)
                    ? isTransmasc
                        ? Ester.T
                        : Ester.E2
                    : ester,
            timeH: selectedTimeH ?? Date.now() / 3600000,
            doseMG: savedDoseMG,
            extras: doseExtras(),
        };

        if (eventToEdit?.reconstructedBatchId !== undefined)
            newEvent.reconstructedBatchId = eventToEdit.reconstructedBatchId;

        if (route === Route.patchRemove && eventToEdit?.route === Route.patchRemove) {
            // The removal editor has no hormone selector. Preserve the recorded hormone and its patch.
            newEvent.ester = eventToEdit.ester;
            if (eventToEdit.patchApplicationId !== undefined)
                newEvent.patchApplicationId = eventToEdit.patchApplicationId;
        }
        let saved = false;
        try {
            saved = await onSave(
                newEvent,
                !historyMedication && !eventToEdit && route === Route.patchApply && replacePreviousPatch,
            );
        } finally {
            // A failed write leaves a draft ready to retry. Swallow double taps
            // after success if the caller keeps the form mounted.
            if (saved) window.setTimeout(rearm, 800);
            else rearm();
        }
    };

    const knownEsters = useMemo(() => {
        if (isTransmasc) {
            switch (route) {
                case Route.injection:
                case Route.sc:
                    return INJECTABLE_TESTOSTERONE_ESTERS;
                default:
                    return [Ester.T];
            }
        }
        switch (route) {
            case Route.injection:
                return [Ester.EB, Ester.EV, Ester.EC, Ester.EN, Ester.EU, Ester.LEUP, Ester.TRIP];
            case Route.oral:
                return [Ester.E2, Ester.EV, Ester.CPA, Ester.SPIRO, Ester.BICA, Ester.MPA, Ester.RLX];
            case Route.sublingual:
                return [Ester.E2, Ester.EV];
            default:
                return [Ester.E2];
        }
    }, [route, isTransmasc]);
    const availableEsters = useMemo(() => {
        const savedEster = prefilledDose?.route === route ? prefilledDose.ester : undefined;
        return savedEster && !knownEsters.includes(savedEster) ? [...knownEsters, savedEster] : knownEsters;
    }, [knownEsters, prefilledDose, route]);

    const prefilledRoute = prefilledDose?.route ?? eventToEdit?.route;
    const availableRoutes = useMemo(() => {
        const routes = menuRoutes(isTransmasc).filter(value => !historyMedication || value !== Route.patchRemove);
        return prefilledRoute && !routes.includes(prefilledRoute) ? [...routes, prefilledRoute] : routes;
    }, [historyMedication, isTransmasc, prefilledRoute]);

    useEffect(() => {
        if (!availableRoutes.includes(route)) {
            setRoute(availableRoutes[0]);
        }
    }, [availableRoutes, route]);

    // A route whose list doesn't hold the current drug starts on the drug last
    // logged by that route, then on the list's first. A new dose opens on the
    // last one taken, often a daily antiandrogen, and switching that to
    // Injection would otherwise land on whatever comes first (EB) rather than
    // the EV the person always injects.
    useEffect(() => {
        if (!availableEsters.includes(ester)) {
            let last: DoseEvent | null = null;
            for (const e of events) {
                if (
                    isIndividuallyLoggedDose(e) &&
                    e.route === route &&
                    availableEsters.includes(e.ester) &&
                    (!last || e.timeH > last.timeH)
                )
                    last = e;
            }
            setEster(last?.ester ?? availableEsters[0]);
        }
    }, [availableEsters, ester, events, route]);

    const doseGuide = useMemo(() => {
        // The thresholds are estradiol's; they say nothing about anything else.
        if (!isEstradiolEster(ester)) return null;
        // The built-in dose thresholds (DOSE_GUIDE_CONFIG) are calibrated for
        // feminizing HRT (E2). They would be misleading for testosterone dosing,
        // so skip the guide entirely in transmasc mode.
        if (isTransmasc) return null;
        const cfg = DOSE_GUIDE_CONFIG[route];
        if (!cfg) return null;
        if (route === Route.patchApply && patchMode === 'dose' && cfg.requiresRate) {
            return { config: cfg, level: null, value: null, showRateHint: true as const };
        }
        const rawVal = route === Route.patchApply || !useRawAmount ? amountValue : doseMG * factor;
        const value = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : null;
        let level: DoseLevelKey | null = null;
        if (value !== null) {
            const [low, medium, high, veryHigh] = cfg.thresholds;
            if (value <= low) level = 'low';
            else if (value <= medium) level = 'medium';
            else if (value <= high) level = 'high';
            else if (value <= veryHigh) level = 'very_high';
            else level = 'above';
        }
        return { config: cfg, level, value, showRateHint: false as const };
    }, [route, patchMode, amountValue, doseMG, factor, useRawAmount, ester, isTransmasc]);

    // Recent-use heads-up, based on doses already logged (not the still-unsaved
    // value being typed here). Covers CPA and injections too, which the static
    // per-dose guide above doesn't — see getDoseAdvisory in logic.ts.
    const doseAdvisory = useMemo(() => getDoseAdvisory(events.filter(isIndividuallyLoggedDose)), [events]);

    const guideUnitLabel = doseGuide?.config ? t(`dose.guide.unit.${doseGuide.config.unitKey}`) : '';
    const guideRangeText = doseGuide?.config
        ? `${doseGuide.config.thresholds.map(threshold => `≤ ${formatGuideNumber(threshold, locale)}`).join(', ')} ${guideUnitLabel}`
        : '';
    const guideBadgeClass = doseGuide?.level ? LEVEL_BADGE_STYLES[doseGuide.level] : '';
    // The record a delete confirm is about, as its row reads: what, how much,
    // and how and when it was taken. With a dozen identical CPA rows the
    // time is what tells them apart.
    const describeDose = (ev: DoseEvent) => {
        const rate = ev.extras[ExtraKey.releaseRateUGPerDay];
        const what =
            ev.route === Route.patchRemove
                ? t('route.patchRemove')
                : doseOf(
                      rate
                          ? `${formatRecordSummary(rate, locale)} µg/d`
                          : `${formatRecordSummary(trimDose(ev.doseMG), locale)} mg`,
                      drugLabel(ev.ester, t),
                      t,
                  );
        const when = new Date(ev.timeH * 3600000).toLocaleString(LOCALE_MAP[lang] || 'en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        });
        return ev.route === Route.patchRemove
            ? `${what}\n${when}`
            : `${what}\n${t('dose.line_when')
                  .replace('{route}', t(`route.${ev.route}`))
                  .replace('{when}', when)}`;
    };

    const confirmAndOpenExternal = (url: string) => {
        const host = (() => {
            try {
                return new URL(url).hostname.replace(/^www\./, '');
            } catch {
                return url;
            }
        })();
        const confirmText = t('drawer.model_confirm').replace('mahiro.uk', host);
        showDialog('confirm', confirmText, () => {
            window.open(url, '_blank', 'noopener,noreferrer');
        });
    };
    const canLoadTemplate = !historyMedication && !eventToEdit && templates.length > 0;
    const renderLoadTemplateControl = () => {
        // Hidden rather than greyed out while there is nothing to load: a dead
        // button gave no hint why. It appears once the bookmark button in the
        // footer has saved a first template.
        if (!canLoadTemplate) return null;

        return (
            <div className="relative">
                <button
                    ref={loadTemplateButtonRef}
                    type="button"
                    onClick={() => setShowTemplateMenu(!showTemplateMenu)}
                    aria-expanded={showTemplateMenu}
                    className="px-2 py-1 text-xs font-medium rounded flex items-center gap-1 text-[var(--accent-ink)] hover:bg-[var(--accent-subtle)] dark:hover:bg-[var(--accent-subtle)]/20"
                    title={t('template.load_title')}
                >
                    {/* The bookmark gives way to the tick for a moment once a
                        template is loaded, the swap CopyTick makes for Copy. */}
                    <span className="inline-grid shrink-0 place-items-center" aria-hidden="true">
                        <Bookmark
                            size={14}
                            data-hidden={templateTick === 'loaded'}
                            className="copy-glyph col-start-1 row-start-1"
                        />
                        <Tick
                            on={templateTick === 'loaded'}
                            size={14}
                            tone="current"
                            className="col-start-1 row-start-1"
                        />
                    </span>
                    <span>{t('template.load_title')}</span>
                </button>
                {showTemplateMenu && (
                    <div
                        ref={templateMenuRef}
                        className="absolute right-0 top-full mt-1 glass-elevated rounded-xl border-(length:--hairline) w-64 max-h-64 overflow-y-auto z-50"
                    >
                        <div className="py-1" data-prompt-area>
                            {templates.map((template: DoseTemplate) => (
                                <div
                                    key={template.id}
                                    className="group flex items-center justify-between px-3 py-2.5 hover:bg-[var(--surface-hover)] border-b-(length:--hairline) border-[var(--border)] last:border-b-0"
                                >
                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleLoadTemplate(template);
                                            closeTemplateMenu();
                                        }}
                                        className="flex-1 text-left"
                                    >
                                        <div className="whitespace-pre-line text-sm font-medium text-[var(--text)]">
                                            {template.name.replaceAll(' · ', '\n')}
                                        </div>
                                        <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                                            <span className="block">{t(`route.${template.route}`)}</span>
                                            <span className="block">
                                                {template.extras[ExtraKey.releaseRateUGPerDay]
                                                    ? `${formatRecordSummary(template.extras[ExtraKey.releaseRateUGPerDay], locale)} µg/d`
                                                    : `${formatRecordSummary(trimDose(template.doseMG), locale)} mg`}
                                            </span>
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={e => {
                                            e.stopPropagation();
                                            showDialog(
                                                'confirm',
                                                template.name,
                                                () => {
                                                    closeTemplateMenu();
                                                    onDeleteTemplate(template.id);
                                                },
                                                {
                                                    danger: true,
                                                    title: t('template.delete_confirm'),
                                                    confirmLabel: t('btn.delete'),
                                                },
                                            );
                                        }}
                                        // Shown on hover where there is one; at rest, muted, on a
                                        // touch screen, where it used to take taps unseen.
                                        className="tap-target opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)] rounded shrink-0"
                                        title={t('btn.delete')}
                                        aria-label={`${t('btn.delete')} ${template.name}`}
                                    >
                                        <Trash size={13} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    // A real form, so Enter in a field (or Go on a phone keyboard) saves.
    // noValidate: the browser's own bubbles would block a save over a step
    // mismatch the dose fields don't care about; handleSave checks the values.
    return (
        <form
            className="flex flex-col h-full"
            noValidate
            onSubmit={e => {
                e.preventDefault();
                handleSave();
            }}
        >
            {/* Save Template Dialog Overlay */}
            {/* Save Template Dialog Overlay (Removed) */}

            {/* Header */}
            {!isInline && !hideHeader && (
                <div className="px-6 py-4 border-b-(length:--hairline) border-[var(--border)] flex justify-between items-center shrink-0">
                    <h3 className="text-sm font-semibold text-[var(--text)]">
                        {eventToEdit ? t('modal.dose.edit_title') : t('modal.dose.add_title')}
                    </h3>
                    <div className="flex gap-2 items-center">
                        {renderLoadTemplateControl()}
                        <button
                            type="button"
                            onClick={onCancel}
                            className="p-1.5 hover:bg-[var(--surface-hover)] rounded-lg"
                            aria-label={t('btn.cancel')}
                        >
                            <Close size={18} className="text-[var(--text-muted)]" />
                        </button>
                    </div>
                </div>
            )}

            {/* Inline Header (Simpler) */}
            {isInline && (!hideHeader || canLoadTemplate) && (
                <div
                    className={`pb-4 border-b-(length:--hairline) border-[var(--border)] flex items-center ${hideHeader ? 'justify-end' : 'justify-between'}`}
                >
                    {!hideHeader && (
                        <span className="text-xs font-semibold text-[var(--text-muted)]">
                            {t('timeline.add_title')}
                        </span>
                    )}
                    {renderLoadTemplateControl()}
                </div>
            )}

            <div
                className={`space-y-4 flex-1 ${!isInline ? 'overflow-y-auto px-6 pb-4' : hideHeader ? 'pb-2' : 'pb-4'}`}
            >
                {onAddPastDoses && (
                    <button
                        type="button"
                        className="btn-ghost logging-touch-target min-h-11 text-[var(--accent-ink)]"
                        disabled={isSaving}
                        onClick={event => {
                            if (!isSavingRef.current) onAddPastDoses(event.currentTarget);
                        }}
                    >
                        {t('history.past.title')}
                    </button>
                )}
                {/* Time */}
                <div ref={timeRowRef} hidden={historyMedication}>
                    <button
                        ref={timeButtonRef}
                        type="button"
                        onClick={() => setIsDatePickerOpen(v => !v)}
                        className="w-full flex items-center justify-between py-[18px] border-b-(length:--hairline) border-[var(--border)] text-start"
                    >
                        <span className="text-sm text-[var(--text)]">{t('field.time')}</span>
                        <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                            <span className="text-sm tabular-nums">
                                {selectedTimeH !== null
                                    ? new Date(selectedTimeH * 3600000).toLocaleString(LOCALE_MAP[lang] || 'en-US', {
                                          month: 'short',
                                          day: 'numeric',
                                          year: 'numeric',
                                          hour: '2-digit',
                                          minute: '2-digit',
                                          hour12: false,
                                      })
                                    : t('time.now')}
                            </span>
                            <SelectChevron open={isDatePickerOpen} />
                        </div>
                    </button>
                    <DateTimePicker
                        isOpen={isDatePickerOpen}
                        inline
                        onClose={closeDatePicker}
                        onConfirm={date => {
                            const next = date.getTime() / 3600000;
                            setSelectedTimeH(current =>
                                current !== null && Math.floor(current * 60) === Math.floor(next * 60) ? current : next,
                            );
                        }}
                        onPendingDraftChange={setHasPendingTimeDraft}
                        initialDate={selectedTimeH === null ? undefined : new Date(selectedTimeH * 3600000)}
                        mode="datetime"
                        title={t('field.time')}
                    />
                </div>

                {/* Route */}
                <CustomSelect
                    label={t('field.route')}
                    value={route}
                    onChange={val => {
                        if (val !== route) setReplacePreviousPatch(false);
                        setRoute(val as Route);
                    }}
                    options={availableRoutes.map(r => ({
                        value: r,
                        label: t(`route.${r}`),
                    }))}
                />

                {route === Route.patchRemove && (
                    <div className="text-xs text-[var(--text-muted)] bg-[var(--surface-hover)] p-3 rounded-[var(--radius-md)]">
                        {t('patch.remove_hint')}
                    </div>
                )}

                {route !== Route.patchRemove && (
                    <>
                        {/* Ester Selection */}
                        {availableEsters.length > 1 && (
                            <CustomSelect
                                label={t('field.ester')}
                                value={ester}
                                onChange={val => setEster(val as Ester)}
                                options={availableEsters.map(e => ({
                                    value: e,
                                    label: drugLabel(e, t),
                                    description: productNames(route, e, t) || undefined,
                                }))}
                            />
                        )}

                        {!pelletByRate && quickDoses && onAddQuickDose && onDeleteQuickDose && (
                            <div className="mt-2">
                                <QuickDoseButtons
                                    route={route}
                                    ester={ester}
                                    quickDoses={quickDoses}
                                    currentDose={savedDoseMG}
                                    onSelectDose={val => handleRawChange(formatAmount(val))}
                                    onAddQuickDose={onAddQuickDose}
                                    onDeleteQuickDose={onDeleteQuickDose}
                                />
                            </div>
                        )}

                        <div ref={fieldsRef} className="dose-fields mt-2">
                            {hasPelletRate && (
                                <div className="space-y-2 pb-3">
                                    <Segmented<'dose' | 'rate'>
                                        aria-label={t('plan.dose')}
                                        options={[
                                            { id: 'rate', label: t('field.patch_rate') },
                                            { id: 'dose', label: t('field.patch_total') },
                                        ]}
                                        value={pelletMode}
                                        onChange={setPelletMode}
                                    />
                                    {pelletByRate && (
                                        <p className="field-hint tabular-nums">
                                            {formatAmount(pelletRate)} {t('dose.guide.unit.ug_day')}
                                        </p>
                                    )}
                                </div>
                            )}
                            {rawDoseOnly && !pelletByRate && (
                                <div className="space-y-1.5">
                                    <label htmlFor={rawDoseId} className="field-label">
                                        {t('field.dose_raw')}
                                    </label>
                                    <input
                                        id={rawDoseId}
                                        name="doseMG"
                                        {...refusedFieldProps(shownIssue?.field === 'raw', doseErrorId)}
                                        type="text"
                                        inputMode="decimal"
                                        value={rawDose}
                                        onChange={event => handleRawChange(event.target.value)}
                                        className="input-base w-full text-[var(--text)] font-medium"
                                        placeholder="0.0"
                                        style={{ fontSize: '16px' }}
                                    />
                                </div>
                            )}
                            {injectionFields && (
                                <InjectionFields
                                    ester={ester}
                                    rawDose={rawDose}
                                    e2Dose={e2Dose}
                                    onRawChange={handleRawChange}
                                    onE2Change={handleE2Change}
                                    route={route}
                                    errorField={shownIssue?.field}
                                    errorId={doseErrorId}
                                />
                            )}

                            {route === Route.oral && (
                                <OralFields
                                    ester={ester}
                                    rawDose={rawDose}
                                    e2Dose={e2Dose}
                                    onRawChange={handleRawChange}
                                    onE2Change={handleE2Change}
                                    route={route}
                                    errorField={shownIssue?.field}
                                    errorId={doseErrorId}
                                />
                            )}

                            {route === Route.sublingual && (
                                <SublingualFields
                                    ester={ester}
                                    rawDose={rawDose}
                                    e2Dose={e2Dose}
                                    onRawChange={handleRawChange}
                                    onE2Change={handleE2Change}
                                    slTier={slTier}
                                    setSlTier={setSlTier}
                                    useCustomTheta={useCustomTheta}
                                    setUseCustomTheta={setUseCustomTheta}
                                    customHoldInput={customHoldInput}
                                    setCustomHoldInput={setCustomHoldInput}
                                    customHoldValue={customHoldValue}
                                    setCustomHoldValue={setCustomHoldValue}
                                    thetaFromHold={thetaForCustomHold}
                                    route={route}
                                    errorField={shownIssue?.field}
                                    errorId={doseErrorId}
                                />
                            )}

                            {route === Route.gel && (
                                <GelFields
                                    ester={ester}
                                    gelSite={gelSite}
                                    setGelSite={setGelSite}
                                    e2Dose={e2Dose}
                                    onE2Change={handleE2Change}
                                    siteBioavailability={bioMultiplier / factor}
                                    errorField={shownIssue?.field}
                                    errorId={doseErrorId}
                                />
                            )}

                            {route === Route.patchApply && (
                                <PatchFields
                                    patchMode={patchMode}
                                    setPatchMode={setPatchMode}
                                    patchRate={patchRate}
                                    setPatchRate={setPatchRate}
                                    rawDose={rawDose}
                                    onRawChange={handleRawChange}
                                    patchWearDays={patchWearDays}
                                    setPatchWearDays={setPatchWearDays}
                                    errorField={shownIssue?.field}
                                    errorId={doseErrorId}
                                />
                            )}
                            {route === Route.patchApply && !eventToEdit && !historyMedication && (
                                <div className="mt-4">
                                    <PatchReplacementSwitch
                                        context="manual"
                                        checked={replacePreviousPatch}
                                        onChange={setReplacePreviousPatch}
                                    />
                                </div>
                            )}
                        </div>
                        {shownIssue && (
                            <p id={doseErrorId} role="alert" className="mt-2 ps-1 text-xs text-[var(--danger)]">
                                {shownIssue.message}
                            </p>
                        )}

                        {/* Injection-specific guide from mtf.wiki */}
                        {route === Route.injection && !isTransmasc && isEstradiolEster(ester) && (
                            <div className="mt-3 border-t-(length:--hairline) border-[var(--border)] pt-3">
                                {/* The safety warning stays in view; the rest folds. */}
                                <GuideFold
                                    icon={
                                        <span className="icon-line text-sm">
                                            <Warning className="w-4 h-4 text-[var(--warning)]" />
                                        </span>
                                    }
                                    heading={
                                        <span className="text-sm font-semibold text-[var(--text)]">
                                            {t('inj.guide.title')}
                                        </span>
                                    }
                                    lead={
                                        <span className="block text-sm text-[var(--warning)] mt-0.5">
                                            {t('inj.guide.safety')}
                                        </span>
                                    }
                                >
                                    <div className="pt-3 space-y-3">
                                        {/* Usage & Dosage */}
                                        <div className="space-y-1.5 pl-6">
                                            <p className="text-sm text-[var(--text-muted)]">
                                                {t('inj.guide.route_methods')}
                                            </p>
                                            <p className="text-xs font-medium text-[var(--danger)]">
                                                {t('inj.guide.route_warn')}
                                            </p>
                                            <p className="text-sm font-semibold text-[var(--text)] mt-1">
                                                {t('inj.guide.dosage_title')}
                                            </p>
                                            <ul className="text-sm text-[var(--text-muted)] space-y-0.5 list-disc list-inside">
                                                <li>{t('inj.guide.dosage_ev')}</li>
                                                <li>{t('inj.guide.dosage_ec')}</li>
                                            </ul>
                                            <a
                                                href="https://transfemscience.org/misc/injectable-e2-simulator/"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                onClick={e => {
                                                    e.preventDefault();
                                                    confirmAndOpenExternal(
                                                        'https://transfemscience.org/misc/injectable-e2-simulator/',
                                                    );
                                                }}
                                                className="inline-flex items-center gap-1 text-sm text-[var(--accent-ink)] hover:underline mt-0.5"
                                            >
                                                {t('inj.guide.sim_link')}
                                                <External size={13} />
                                            </a>
                                        </div>

                                        {/* Precautions */}
                                        <div className="pl-6 space-y-1">
                                            <p className="text-sm font-semibold text-[var(--text)]">
                                                {t('inj.guide.notes_title')}
                                            </p>
                                            <ul className="text-xs text-[var(--text-muted)] space-y-1.5 list-disc list-inside leading-relaxed">
                                                <li>{t('inj.guide.note_1')}</li>
                                                <li>{t('inj.guide.note_2')}</li>
                                                <li className="font-semibold text-[var(--danger)]">
                                                    {t('inj.guide.note_3')}
                                                </li>
                                                <li>
                                                    <span className="font-semibold text-[var(--warning)]">
                                                        {t('inj.guide.note_4')}
                                                    </span>
                                                </li>
                                                <li>{t('inj.guide.note_5')}</li>
                                                <li>{t('inj.guide.note_6')}</li>
                                                <li>{t('inj.guide.note_7')}</li>
                                                <li>{t('inj.guide.note_8')}</li>
                                                <li>{t('inj.guide.note_9')}</li>
                                            </ul>
                                        </div>

                                        {/* Source */}
                                        <a
                                            href="https://mtf.wiki/zh-cn/docs/medicine/estrogen/injection"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={e => {
                                                e.preventDefault();
                                                confirmAndOpenExternal(
                                                    'https://mtf.wiki/zh-cn/docs/medicine/estrogen/injection',
                                                );
                                            }}
                                            className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--accent-ink)]"
                                        >
                                            {t('inj.guide.source')}
                                            <External size={12} />
                                        </a>
                                    </div>
                                </GuideFold>
                            </div>
                        )}

                        {/* CPA dosage hint: the recommended dose stays in view, the two other regimens fold. */}
                        {ester === Ester.CPA && (
                            <div className="mt-3 p-3 rounded-[var(--radius-lg)] border-(length:--hairline) border-[var(--border)] bg-[var(--surface-muted)]">
                                <GuideFold
                                    icon={
                                        <span className="icon-line text-sm me-1">
                                            <Info className="w-5 h-5 text-[var(--text-muted)]" />
                                        </span>
                                    }
                                    heading={
                                        <span className="text-sm font-bold text-[var(--text)]">
                                            {t('dose.guide.title')}
                                        </span>
                                    }
                                    lead={
                                        <span className="mt-2.5 block text-xs text-[var(--text-muted)] leading-relaxed">
                                            {t('dose.guide.cpa_hint.rec')}
                                        </span>
                                    }
                                >
                                    {/* Hangs under the heading, clear of the icon (20px + 12px). */}
                                    <ul className="ps-8 pt-1 space-y-1">
                                        {(['combo', 'ultralow'] as const).map(key => (
                                            <li
                                                key={key}
                                                className="flex items-start gap-1.5 text-xs text-[var(--text-muted)] leading-relaxed"
                                            >
                                                <span className="mt-1.5 w-1 h-1 rounded-full bg-[var(--text-muted)] shrink-0" />
                                                {t(`dose.guide.cpa_hint.${key}`)}
                                            </li>
                                        ))}
                                    </ul>
                                </GuideFold>
                            </div>
                        )}

                        {/* Dose guide for non-injection routes. Only once there is a
                            dose to place: before that it was three lines of
                            "enter a dose" and bare thresholds on every new form. */}
                        {doseGuide &&
                            (doseGuide.value !== null ||
                                (doseGuide.showRateHint && recordDecimalValue(rawDose, locale) > 0)) && (
                                <div className="mt-2 pt-2 border-t-(length:--hairline) border-[var(--border)] flex gap-2">
                                    <span className="icon-line text-xs">
                                        <Info className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                    </span>
                                    <div className="space-y-0.5 min-w-0">
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs font-semibold text-[var(--text)]">
                                                {t('dose.guide.title')}
                                            </span>
                                            {doseGuide.level && (
                                                <span className={`text-xs font-medium ${guideBadgeClass}`}>
                                                    {t(`dose.guide.level.${doseGuide.level}`)}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)]">
                                            {t('dose.guide.current')}:{' '}
                                            {doseGuide.value !== null
                                                ? `${formatGuideNumber(doseGuide.value, locale)} ${guideUnitLabel}`
                                                : t('dose.guide.current_blank')}
                                        </p>
                                        {guideRangeText && (
                                            <p className="text-xs text-[var(--text-muted)] leading-snug">
                                                {t('dose.guide.reference')}: {guideRangeText}
                                            </p>
                                        )}
                                        {doseGuide.showRateHint && (
                                            <p className="text-xs text-[var(--warning)] leading-snug">
                                                {t('dose.guide.patch_rate_hint')}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            )}

                        {/* Recent-use heads-up — logged doses already running high */}
                        {doseAdvisory && (
                            <div className="mt-2 pt-2 border-t-(length:--hairline) border-[var(--border)]">
                                <DoseAdvisoryLine advisory={doseAdvisory} t={t} />
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Footer Buttons. On a phone the template controls and Save
                share one row, Save taking the rest of it; on rows of their own
                they put Save under the floating nav for an injection at
                390x844. Save keeps a 12rem basis, so when the template name
                field opens it drops to a full row below. Cancel and Save (the
                edit form in the list) keep a row of their own; at the largest
                text sizes the two wrap and each takes the full width. */}
            <div
                className={`flex flex-wrap gap-x-2 gap-y-2 justify-between items-center shrink-0 border-t-(length:--hairline) border-[var(--border)] ${!isInline ? 'px-6 py-3' : hideHeader ? 'py-2' : 'py-3'}`}
            >
                {saveBlockedReason && (
                    <p id={saveBlockedReasonId} className="basis-full text-xs text-[var(--danger)]">
                        {saveBlockedReason}
                    </p>
                )}
                {/* Says what the tick shows, for anyone who can't see it. */}
                <span role="status" className="sr-only">
                    {templateTick === 'saved'
                        ? t('template.saved')
                        : templateTick === 'loaded'
                          ? t('template.loaded')
                          : ''}
                </span>
                <div className={historyMedication ? 'hidden' : 'flex gap-2 items-center flex-wrap min-h-10'}>
                    {/* Template Save Section. Both halves clip, to collapse to
                        nothing in turn, so their buttons draw the focus ring
                        inside their own box, where it isn't cut off. */}
                    <div className="flex items-center">
                        <div
                            className={`overflow-hidden flex items-center ${
                                showSaveTemplateInput ? 'w-[14rem] sm:w-[13.5rem] opacity-100' : 'w-0 opacity-0'
                            }`}
                            {...inertWhen(!showSaveTemplateInput)}
                        >
                            <input
                                ref={templateInputRef}
                                type="text"
                                value={templateName}
                                onChange={e => setTemplateName(e.target.value)}
                                onKeyDown={e => {
                                    // Enter here names the template; it must not save the dose.
                                    // Except the Enter that commits an IME conversion (kana to
                                    // kanji, pinyin to hanzi): that one only finishes the word.
                                    // Safari sends its keydown after compositionend, with
                                    // isComposing false, so keyCode 229 is what gives it away.
                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                                        e.preventDefault();
                                        handleSaveAsTemplate();
                                    }
                                }}
                                placeholder={t('template.name_placeholder')}
                                className="input-base flex-1 min-w-0 text-sm text-[var(--text)]"
                                style={{ fontSize: '16px' }}
                            />
                            <button
                                type="button"
                                onClick={handleSaveAsTemplate}
                                className="p-1.5 ml-1 text-[var(--accent-ink)] hover:bg-[var(--accent-subtle)] dark:hover:bg-[var(--accent-subtle)]/20 rounded shrink-0 focus-inset"
                                aria-label={t('template.save_title')}
                            >
                                <Check size={18} />
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowSaveTemplateInput(false);
                                    setTemplateName('');
                                }}
                                className="p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] rounded shrink-0 focus-inset"
                                aria-label={t('btn.cancel')}
                            >
                                <Close size={18} />
                            </button>
                        </div>

                        <div
                            className={`overflow-hidden ${
                                showSaveTemplateInput ? 'w-0 opacity-0' : 'w-11 opacity-100'
                            }`}
                            {...inertWhen(showSaveTemplateInput)}
                        >
                            <button
                                ref={templateButtonRef}
                                type="button"
                                onClick={() => {
                                    setShowSaveTemplateInput(true);
                                    setShowTemplateMenu(false);
                                }}
                                className="min-h-11 min-w-11 p-2.5 text-[var(--text-muted)] hover:text-[var(--accent-ink)] hover:bg-[var(--surface-hover)] rounded-full flex items-center justify-center focus-inset"
                                title={t('template.save_title')}
                                aria-label={t('template.save_title')}
                            >
                                <span className="inline-grid shrink-0 place-items-center" aria-hidden="true">
                                    <BookmarkPlus
                                        size={18}
                                        data-hidden={templateTick === 'saved'}
                                        className="copy-glyph col-start-1 row-start-1"
                                    />
                                    <Tick on={templateTick === 'saved'} size={18} className="col-start-1 row-start-1" />
                                </span>
                            </button>
                        </div>
                    </div>

                    {/* Delete Event (only when editing) */}
                    {eventToEdit && (
                        <button
                            type="button"
                            onClick={() => {
                                setShowSaveTemplateInput(false);
                                setShowTemplateMenu(false);
                                showDialog(
                                    'confirm',
                                    describeDose(eventToEdit),
                                    async () => {
                                        if (!(await onDelete(eventToEdit.id))) return;
                                        onCancel();
                                    },
                                    {
                                        danger: true,
                                        title: t('modal.dose.delete_confirm'),
                                        confirmLabel: t('btn.delete'),
                                    },
                                );
                            }}
                            className="logging-touch-target p-2 text-[var(--text-muted)] hover:text-[var(--danger)] rounded flex items-center justify-center"
                            title={t('btn.delete')}
                            aria-label={t('btn.delete')}
                        >
                            <Trash size={18} />
                        </button>
                    )}
                </div>

                <div
                    className={`flex flex-wrap gap-x-2 gap-y-2 ml-auto grow ${hideHeader ? 'basis-full' : 'basis-48'} sm:grow-0 sm:basis-auto justify-end`}
                >
                    {hideHeader && (
                        <button
                            type="button"
                            onClick={onCancel}
                            disabled={isSaving}
                            className="logging-touch-target flex-1 sm:flex-none sm:min-w-[88px] flex items-center justify-center px-4 py-2 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] rounded-md text-sm"
                        >
                            {t('btn.cancel')}
                        </button>
                    )}
                    <button
                        type="submit"
                        disabled={isSaving || Boolean(saveBlockedReason)}
                        aria-describedby={saveBlockedReason ? saveBlockedReasonId : undefined}
                        className="btn-primary logging-touch-target flex-1 sm:flex-none sm:min-w-[88px]"
                    >
                        {isSaving ? (
                            <Busy size={16} className="animate-spin" />
                        ) : (
                            <>
                                {!historyMedication && <Save size={16} />}
                                <span>{t(historyMedication ? 'onboarding.next' : 'btn.save')}</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </form>
    );
};

export default DoseForm;
