import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { Ester, Route } from '../../src/domain/types';
import type {
    DoseReminderOpen,
    DoseReminderRule,
    DoseReminderStatus,
} from '../../src/platform/contracts/doseReminders';
import { WEB_STORE_LOCK } from '../../src/platform/web/recordStore';
import { scheduleDoseReminders } from '../../src/utils/doseReminders';
import type { PlanItem } from '../../src/utils/plan';
import { baseStorage, seedStorage, type DoseEventFixture } from '../helpers';

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

const now = new Date('2026-11-23T12:00:00Z');
// The page runs in UTC with a pinned clock, so the civil day under test is
// fixed. The fixture must not follow the zone of the machine that runs the
// test: the plan revision and the reminder targets are written against this
// civil date instead of being derived from Date, so the same fixture holds
// under any TZ the suite is run with.
const CIVIL_DAY = '2026-11-23';
const civilDayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
const plan: PlanItem[] = [
    {
        id: 'synthetic-reminder-plan',
        route: Route.oral,
        ester: Ester.E2,
        doseMG: 2,
        extras: {},
        everyDays: 1,
        timesPerDay: 2,
        schedule: [
            {
                everyDays: 1,
                timesPerDay: 2,
                effectiveOn: CIVIL_DAY,
                firstDay: CIVIL_DAY,
                clockTimes: ['08:00', '10:00'],
            },
        ],
    },
];
const targets = scheduleDoseReminders('transfem', plan, [], now.getTime()).map(({ planKey, minuteOfDay }) => ({
    planKey,
    minuteOfDay,
    day: civilDayNumber(CIVIL_DAY),
    token: `00000000-0000-4000-8000-${String(minuteOfDay).padStart(12, '0')}`,
}));

interface ReminderHarness {
    open(targets: DoseReminderOpen[]): void;
    back(): void;
    resume(): void;
    pending(): number;
    acknowledged: string[];
    acknowledgementAttempts: string[];
    listening(): boolean;
    failNextDoseWrite(): void;
    status(): DoseReminderStatus;
    setEnabledCalls(): boolean[];
    syncs: DoseReminderRule[][];
    scheduleRevisions: (number | undefined)[];
    cancelPlans: { planKey?: string; recordRevision?: number }[];
    releasedPlans: { planKey?: string; cancellationToken?: string }[];
    /** Keep the next setEnabled call open, so the app keeps waiting for it. */
    holdSetEnabled(): void;
    /** Let the held call finish. */
    releaseSetEnabled(): void;
    /** Whether a setEnabled call is waiting on the hold. */
    held(): boolean;
    releaseCancelPlan(): void;
    failChangedScheduleWrites(): void;
}

declare global {
    interface Window {
        __reminderHarness: ReminderHarness;
    }
}

interface BridgeOptions {
    recovering?: boolean;
    failResyncAfterNativeRecovery?: boolean;
    scheduleErrors?: string[];
    settingsUnavailable?: boolean;
    /** The native side starts with reminders off: the app opts in. */
    reminders?: boolean;
    exactAlarmsAllowed?: boolean;
    planCancellation?: 'hold' | 'reject';
    failPlanWrite?: boolean;
    failPlanResync?: boolean;
    failCancellationReleaseOnce?: boolean;
    holdChangedScheduleWrites?: boolean;
    failAcknowledgementOnce?: boolean;
    /** The native side is interrupted once while it removes reminder data. */
    cleanupPendingOnce?: boolean;
}

function installBridge(options: BridgeOptions) {
    const queue: DoseReminderOpen[] = [];
    const listeners = new Map<string, { event: string; notify: (data: object) => void }>();
    let recovering = options.recovering;
    let id = 0;
    let failWrite = false;
    let failPlanWrite = options.failPlanWrite;
    let failPlanResync = options.failPlanResync;
    let failCancellationRelease = options.failCancellationReleaseOnce;
    let failAcknowledgement = options.failAcknowledgementOnce;
    let enabled = options.reminders === true;
    let cleanupPending = false;
    let cleanupPendingOnce = options.cleanupPendingOnce === true;
    let holdGate: Promise<void> | null = null;
    let releaseHold: (() => void) | null = null;
    let heldCall = false;
    let releaseCancel: (() => void) | undefined;
    let releaseSchedule: (() => void) | undefined;
    const changedScheduleGate = options.holdChangedScheduleWrites
        ? new Promise<void>(resolve => (releaseSchedule = resolve))
        : undefined;
    const cancelGate =
        options.planCancellation === 'hold' ? new Promise<void>(resolve => (releaseCancel = resolve)) : undefined;
    let documentToken: string | undefined;
    const setEnabledCalls: boolean[] = [];
    const status = (): DoseReminderStatus => ({
        enabled,
        cleanupPending,
        notificationsAllowed: true,
        exactAlarmsAllowed: options.exactAlarmsAllowed ?? !options.settingsUnavailable,
    });
    const dispatch = (name: string, data: object) => {
        for (const { event, notify } of listeners.values()) {
            if (event === name) notify(data);
        }
    };
    const harness: ReminderHarness = {
        open(targets) {
            queue.push(...targets);
            dispatch('reminderOpen', {});
        },
        back: () => dispatch('backButton', {}),
        resume: () => dispatch('appStateChange', { isActive: true }),
        pending: () => queue.length,
        acknowledged: [],
        acknowledgementAttempts: [],
        listening: () => Array.from(listeners.values()).some(listener => listener.event === 'reminderOpen'),
        failNextDoseWrite: () => {
            failWrite = true;
        },
        status,
        setEnabledCalls: () => [...setEnabledCalls],
        syncs: [],
        scheduleRevisions: [],
        cancelPlans: [],
        releasedPlans: [],
        holdSetEnabled() {
            holdGate = new Promise<void>(resolve => {
                releaseHold = resolve;
            });
        },
        releaseSetEnabled() {
            releaseHold?.();
            releaseHold = null;
            holdGate = null;
        },
        held: () => heldCall,
        releaseCancelPlan: () => releaseCancel?.(),
        failChangedScheduleWrites: () => releaseSchedule?.(),
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
        if (key === 'hrt-events' && failWrite) {
            failWrite = false;
            throw new DOMException('Synthetic dose write failure', 'AbortError');
        }
        if (key === 'hrt-plan' && failPlanWrite && harness.cancelPlans.length) {
            failPlanWrite = false;
            throw new DOMException('Synthetic plan write failure', 'AbortError');
        }
        setItem.call(this, key, value);
    };
    const listenerMethods = [
        { name: 'addListener', rtype: 'callback' },
        { name: 'removeListener', rtype: 'promise' },
    ];
    Object.assign(window, {
        androidBridge: {},
        __reminderHarness: harness,
        Capacitor: {
            PluginHeaders: [
                { name: 'App', methods: listenerMethods },
                {
                    name: 'HrtDoseReminders',
                    methods: [
                        ...listenerMethods,
                        ...[
                            'takeOpen',
                            'acknowledgeOpen',
                            'getStatus',
                            'setEnabled',
                            'openScheduleSession',
                            'syncSchedule',
                            'openSettings',
                            'cancelPlan',
                            'releasePlanCancellation',
                        ].map(name => ({ name, rtype: 'promise' })),
                    ],
                },
            ],
            nativeCallback: (
                _plugin: string,
                _method: string,
                { eventName }: { eventName: string },
                notify: (data: object) => void,
            ) => {
                const key = String(++id);
                listeners.set(key, { event: eventName, notify });
                return key;
            },
            nativePromise: async (
                _plugin: string,
                method: string,
                input: {
                    callbackId?: string;
                    documentToken?: string;
                    enabled?: boolean;
                    rules?: DoseReminderRule[];
                    token?: string;
                    planKey?: string;
                    recordRevision?: number;
                    cancellationToken?: string;
                },
            ) => {
                if (
                    ['syncSchedule', 'cancelPlan', 'releasePlanCancellation'].includes(method) &&
                    (!documentToken || input.documentToken !== documentToken)
                )
                    throw new Error('Inactive reminder document');
                if (method === 'removeListener') listeners.delete(input.callbackId ?? '');
                else if (method === 'takeOpen') return { target: queue.shift() ?? null };
                else if (method === 'acknowledgeOpen' && input.token) {
                    harness.acknowledgementAttempts.push(input.token);
                    if (failAcknowledgement) {
                        failAcknowledgement = false;
                        throw new Error('Synthetic reminder acknowledgement failure');
                    }
                    harness.acknowledged.push(input.token);
                } else if (method === 'getStatus') return status();
                else if (method === 'setEnabled') {
                    const next = input.enabled === true;
                    setEnabledCalls.push(next);
                    enabled = next;
                    // Turning reminders off can be interrupted before the
                    // native side has removed the reminder data.
                    if (!next && cleanupPendingOnce) {
                        cleanupPendingOnce = false;
                        cleanupPending = true;
                    } else cleanupPending = false;
                    // A held call stays open, so the app keeps waiting for it.
                    const gate = holdGate;
                    if (gate) {
                        heldCall = true;
                        try {
                            await gate;
                        } finally {
                            heldCall = false;
                        }
                    }
                    return status();
                } else if (method === 'openSettings') {
                    if (options.settingsUnavailable) throw new Error('Synthetic Android settings launch failure');
                } else if (method === 'openScheduleSession') {
                    documentToken = crypto.randomUUID();
                    return { documentToken };
                } else if (method === 'syncSchedule') {
                    harness.syncs.push(input.rules ?? []);
                    harness.scheduleRevisions.push(input.recordRevision);
                    if (failPlanResync && harness.releasedPlans.length) {
                        failPlanResync = false;
                        throw new Error('Synthetic schedule save failure during recovery');
                    }
                    const code = options.scheduleErrors?.[harness.syncs.length - 1];
                    if (code) throw Object.assign(new Error('Synthetic schedule failure'), { code });
                    if (recovering) {
                        recovering = false;
                        throw Object.assign(new Error('Synthetic Android recovery'), { code: 'REMINDERS_RECOVERING' });
                    }
                    if (options.failResyncAfterNativeRecovery && harness.syncs.length === 2)
                        throw new Error('Synthetic schedule save failure after native recovery');
                    if (changedScheduleGate && harness.cancelPlans.length && input.rules?.length) {
                        await changedScheduleGate;
                        throw new Error('Synthetic changed schedule save failure');
                    }
                } else if (method === 'cancelPlan') {
                    harness.cancelPlans.push({ planKey: input.planKey, recordRevision: input.recordRevision });
                    if (options.planCancellation === 'reject')
                        throw new Error('Synthetic reminder cancellation failure');
                    if (cancelGate) await cancelGate;
                    return { cancellationToken: 'synthetic-plan-cancellation' };
                } else if (method === 'releasePlanCancellation') {
                    harness.releasedPlans.push({ planKey: input.planKey, cancellationToken: input.cancellationToken });
                    if (failCancellationRelease) {
                        failCancellationRelease = false;
                        throw new Error('Synthetic cancellation release failure');
                    }
                } else throw new Error(`Unexpected bridge call ${method}`);
            },
        },
    });
}

async function launch(
    page: Page,
    {
        intro,
        fixtureNow = now,
        fixturePlan = plan,
        fixtureEvents = [],
        ...options
    }: BridgeOptions & {
        intro?: boolean;
        fixtureNow?: Date;
        fixturePlan?: PlanItem[];
        fixtureEvents?: DoseEventFixture[];
    } = {},
) {
    await page.clock.setFixedTime(fixtureNow);
    await seedStorage(
        page.context(),
        baseStorage({
            'hrt-plan': JSON.stringify(fixturePlan),
            'hrt-events': JSON.stringify(fixtureEvents),
            'app-onboarded': String(!intro),
        }),
    );
    await page.addInitScript(installBridge, options);
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.listening())).toBe(true);
}

const review = (page: Page) => page.getByRole('region', { name: 'Dose reminders' });
const records = (page: Page) =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]') as DoseEventFixture[]);
const remindersToggle = (page: Page) => page.getByRole('switch', { name: 'Dose reminders' });
const openReminders = async (page: Page) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
};

test('a timed plan explains how to turn on Android notifications', async ({ page }) => {
    await launch(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await page.getByRole('button', { name: /08:00.*10:00/, expanded: false }).click();
    const clock = page.getByRole('switch', { name: 'Set dose times', exact: true });
    await expect(clock).toHaveAccessibleDescription(
        /In Settings → General, turn on Dose reminders and allow Android notifications\./,
    );
    await expect(page.getByText('Schedule changes start tomorrow.')).toBeVisible();
});

test('notification targets wait through the intro and each can be confirmed separately', async ({ page }) => {
    await launch(page, { intro: true });
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    const acknowledged = () => page.evaluate(() => window.__reminderHarness.acknowledged);
    await expect(skip).toBeVisible();
    await page.evaluate(pending => window.__reminderHarness.open([pending[0], ...pending]), targets);
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.pending())).toBe(0);
    expect(await acknowledged()).toEqual([]);
    expect(await records(page)).toEqual([]);
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(review(page)).toContainText('08:00');
    await expect.poll(acknowledged).toEqual([targets[0].token]);
    await expect(review(page)).toBeFocused();
    await expect(review(page)).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('Tab');
    const firstAction = review(page).getByRole('button', { name: 'Took it', exact: true });
    await expect(firstAction).toBeFocused();
    await expect(firstAction).toHaveCSS('outline-style', 'solid');
    await review(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(review(page)).toContainText('10:00');
    await expect.poll(acknowledged).toEqual(targets.map(target => target.token));
    expect(await records(page)).toEqual([]);
    await review(page).getByRole('button', { name: 'Took it', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    expect(await records(page)).toHaveLength(1);
});

test('a failed dose write survives navigation and record refresh, and retry logs exactly one dose', async ({
    page,
}) => {
    await launch(page);
    await openReminders(page);
    await page.evaluate(pending => {
        window.__reminderHarness.failNextDoseWrite();
        window.__reminderHarness.open(pending);
    }, targets);
    await expect(review(page)).toContainText('08:00');
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.acknowledged)).toEqual([targets[0].token]);
    await review(page).getByRole('button', { name: 'Took it', exact: true }).click();
    await expect(review(page).getByRole('alert')).toContainText('Changes could not be saved');
    expect(await records(page)).toEqual([]);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(review(page).getByRole('alert')).toContainText('Changes could not be saved');
    await expect(review(page)).toBeFocused();

    const refresh = page.getByRole('button', { name: 'Refresh records', exact: true });
    await refresh.click();
    await expect(refresh).toHaveCount(0);
    await expect(review(page)).toContainText('08:00');
    await expect(review(page).getByRole('alert')).toContainText('Changes could not be saved');
    await expect(review(page)).toBeFocused();
    expect(await records(page)).toEqual([]);

    await review(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(review(page)).toContainText('10:00');
    await expect(review(page).getByRole('button', { name: 'Took it', exact: true })).toBeVisible();
    await review(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    expect(await records(page)).toHaveLength(1);
});

test('a retry that commits during record refresh advances to the next queued reminder', async ({ page }) => {
    const earlierDose: DoseEventFixture = {
        id: 'existing-synthetic-dose',
        route: Route.oral,
        ester: Ester.E2,
        doseMG: 2,
        timeH: Date.parse('2026-11-22T07:00:00Z') / 3_600_000,
        extras: {},
    };
    const planOutcomes = () =>
        page.evaluate(() => (JSON.parse(localStorage.getItem('hrt-plan')!) as PlanItem[])[0].outcomes ?? []);
    const acknowledged = () => page.evaluate(() => [...new Set(window.__reminderHarness.acknowledged)]);
    const reminder = review(page);
    const confirm = reminder.getByRole('button', { name: 'Took it', exact: true });
    const retry = reminder.getByRole('button', { name: 'Retry', exact: true });
    const opening = page.getByText('Opening local records…');

    await launch(page, { fixtureEvents: [earlierDose] });
    const initial = await records(page);
    expect(initial.map(event => event.id)).toEqual([earlierDose.id]);
    await page.evaluate(pending => {
        window.__reminderHarness.failNextDoseWrite();
        window.__reminderHarness.open(pending);
    }, targets);
    await expect(reminder).toContainText('08:00');
    await expect.poll(acknowledged).toEqual([targets[0].token]);
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.pending())).toBe(0);
    await confirm.click();
    await expect(reminder.getByRole('alert')).toContainText('Changes could not be saved');
    expect(await records(page)).toEqual(initial);
    expect(await planOutcomes()).toEqual([]);

    // Keep the admitted retry waiting for the real store lock until refresh unmounts the record UI.
    const release = await page.evaluateHandle(async lock => {
        let unlock!: () => void;
        const held = new Promise<void>(resolve => (unlock = resolve));
        await new Promise<void>(resolve => {
            void navigator.locks.request(lock, async () => {
                resolve();
                await held;
            });
        });
        return unlock;
    }, WEB_STORE_LOCK);
    try {
        await retry.click();
        await expect(reminder.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
        await page.getByRole('button', { name: 'Refresh records', exact: true }).click();
        await expect(opening).toBeVisible();
        expect(await records(page)).toEqual(initial);
    } finally {
        await release.evaluate(unlock => unlock());
        await release.dispose();
    }

    await expect(opening).toHaveCount(0);
    const afterRetry = await records(page);
    expect(afterRetry).toHaveLength(2);
    expect(afterRetry).toContainEqual(initial[0]);
    const first = afterRetry.find(event => event.id !== earlierDose.id)!;
    expect(await planOutcomes()).toEqual([expect.objectContaining({ slot: `${CIVIL_DAY}T08:00`, eventId: first.id })]);
    await expect(reminder).toContainText('10:00');
    await expect(confirm).toBeEnabled();
    await expect.poll(acknowledged).toEqual(targets.map(target => target.token));

    await confirm.click();
    await expect(reminder).toHaveCount(0);
    const final = await records(page);
    expect(final).toHaveLength(3);
    expect(final).toEqual(expect.arrayContaining(afterRetry));
    const second = final.find(event => !afterRetry.some(previous => previous.id === event.id))!;
    expect(await planOutcomes()).toEqual([
        expect.objectContaining({ slot: `${CIVIL_DAY}T08:00`, eventId: first.id }),
        expect.objectContaining({ slot: `${CIVIL_DAY}T10:00`, eventId: second.id }),
    ]);
});

test('Retry reminders sends an acknowledgement that previously failed', async ({ page }) => {
    await launch(page, { reminders: true, failAcknowledgementOnce: true });
    await page.evaluate(target => window.__reminderHarness.open([target]), targets[0]);
    await expect(review(page)).toBeVisible();
    const attempts = () => page.evaluate(() => window.__reminderHarness.acknowledgementAttempts);
    await expect.poll(attempts).toEqual([targets[0].token]);
    await openReminders(page);
    const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
    await retry.click();
    await expect.poll(attempts).toEqual([targets[0].token, targets[0].token]);
    expect(await page.evaluate(() => window.__reminderHarness.acknowledged)).toEqual([targets[0].token]);
    await expect(retry).toHaveCount(0);
});

test('native recovery retains the submitted rules and offers retry', async ({ page }) => {
    await launch(page, { recovering: true, reminders: true });
    await openReminders(page);
    const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
    await expect(retry).toBeVisible();
    const syncs = () => page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length));
    expect(await syncs()).toEqual([2]);
    await retry.click();
    await expect.poll(syncs).toEqual([2, 2]);
    await expect(retry).toHaveCount(0);
});

test('a partially accepted schedule keeps the available reminders and offers retry', async ({ page }) => {
    await launch(page, { reminders: true, scheduleErrors: ['REMINDERS_INCOMPLETE', 'REMINDERS_UNAVAILABLE'] });
    await openReminders(page);
    const syncs = () => page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length));
    const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
    const partial = page.getByRole('status').filter({ hasText: 'Some reminders couldn’t be scheduled' });
    await expect(retry).toBeVisible();
    await expect(partial).toContainText('Review your reminder times');
    expect(await syncs()).toEqual([2]);

    await retry.click();
    await expect.poll(syncs).toEqual([2, 2]);
    await expect(retry).toBeVisible();
    await expect(partial).toBeVisible();
    expect(await syncs()).toEqual([2, 2]);
});

test('an empty fallback saved during native recovery clears the old partial status', async ({ page }) => {
    await launch(page, {
        reminders: true,
        scheduleErrors: [
            'REMINDERS_INCOMPLETE',
            'REMINDERS_UNAVAILABLE',
            'REMINDERS_RECOVERING',
            'REMINDERS_UNAVAILABLE',
        ],
    });
    await openReminders(page);
    const partial = page.getByRole('status').filter({ hasText: 'Some reminders couldn’t be scheduled' });
    const syncs = () => page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length));
    await expect(partial).toBeVisible();
    await page.getByRole('button', { name: /^Language/ }).click();
    await page.getByRole('button', { name: 'Deutsch', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-DE');
    await expect.poll(syncs).toEqual([2, 2, 0]);

    const english = page.getByRole('button', { name: 'English', exact: true });
    if (!(await english.isVisible())) await page.getByRole('button', { name: /^Sprache/ }).click();
    await english.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect.poll(syncs).toEqual([2, 2, 0, 2, 0]);
    await expect(partial).toHaveCount(0);
});

test('a successful reminder sync on resume clears the prior scheduling error', async ({ page }) => {
    await launch(page, { recovering: true, reminders: true });
    await openReminders(page);
    const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
    await expect(retry).toBeVisible();
    await page.evaluate(() => window.__reminderHarness.resume());
    await expect
        .poll(() => page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length)))
        .toEqual([2, 2]);
    await expect(retry).toHaveCount(0);
});

test('a failed resync on resume keeps rules already saved by Android recovery', async ({ page }) => {
    await launch(page, { reminders: true, recovering: true, failResyncAfterNativeRecovery: true });
    await openReminders(page);
    const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
    await expect(retry).toBeVisible();
    const syncs = () => page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length));
    expect(await syncs()).toEqual([2]);
    await page.evaluate(() => window.__reminderHarness.resume());
    await expect.poll(syncs).toEqual([2, 2]);
    await retry.click();
    await expect(retry).toHaveCount(0);
    expect(await syncs()).toEqual([2, 2, 2]);
});

test('an Android settings launch failure gives instructions for opening settings manually', async ({ page }) => {
    await launch(page, { settingsUnavailable: true, reminders: true });
    await openReminders(page);
    await page.getByRole('button', { name: 'Allow precise timing', exact: true }).click();
    await expect(
        page
            .getByText('Couldn’t open Android settings. Try again or open Settings on your device.', { exact: true })
            .filter({ visible: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry reminders', exact: true })).toHaveCount(0);
});

test('reminders stay off until the user opts in, and opting out stops the schedule', async ({ page }) => {
    await launch(page);
    await openReminders(page);
    const toggle = remindersToggle(page);
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    // Nothing is scheduled while the reminders are off.
    expect(await page.evaluate(() => window.__reminderHarness.syncs)).toEqual([]);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    // The clock times of the plan are the rules the native side keeps.
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.syncs.length)).toBe(1);
    const rules = await page.evaluate(() => window.__reminderHarness.syncs[0]);
    expect(rules.map(rule => rule.minuteOfDay).sort((a, b) => a - b)).toEqual([480, 600]);
    expect(rules.map(rule => rule.planKey)).toEqual([targets[0].planKey, targets[0].planKey]);
    expect(rules.map(rule => rule.firstDay)).toEqual([targets[0].day, targets[0].day]);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => window.__reminderHarness.status().enabled)).toBe(false);
    // The native side removes the alarms itself, so nothing else is scheduled.
    expect(await page.evaluate(() => window.__reminderHarness.syncs.length)).toBe(1);
    expect(await page.evaluate(() => window.__reminderHarness.setEnabledCalls())).toEqual([true, false]);
});

test('a successful Android settings launch says nothing about a failure', async ({ page }) => {
    await launch(page, { reminders: true, exactAlarmsAllowed: false });
    await openReminders(page);
    await page.getByRole('button', { name: 'Allow precise timing', exact: true }).click();
    await expect(
        page
            .getByText('Couldn’t open Android settings. Try again or open Settings on your device.', { exact: true })
            .filter({ visible: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry reminders', exact: true })).toHaveCount(0);
});

test('an interrupted cleanup keeps the cleanup offer until the status clears', async ({ page }) => {
    await launch(page, { reminders: true, cleanupPendingOnce: true });
    await openReminders(page);
    const toggle = remindersToggle(page);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    const notice = page.getByRole('status').filter({ hasText: 'Reminders are off' });
    await expect(notice).toBeVisible();
    // The reminders are off already, so the offer is to retry the cleanup.
    const retry = page.getByRole('button', { name: 'Retry cleanup', exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry reminders', exact: true })).toHaveCount(0);
    // The retry asks the native side to remove the reminder data again.
    await retry.click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry cleanup', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.__reminderHarness.setEnabledCalls())).toEqual([false, false]);
    expect(await page.evaluate(() => window.__reminderHarness.status().cleanupPending)).toBe(false);
});

test('the cleanup offer is a disabled action while the cleanup is still running', async ({ page }) => {
    await launch(page, { reminders: true, cleanupPendingOnce: true });
    await openReminders(page);
    await remindersToggle(page).click();
    const notice = page.getByRole('status').filter({ hasText: 'Reminders are off' });
    await expect(notice).toBeVisible();
    const retry = page.getByRole('button', { name: 'Retry cleanup', exact: true });
    await expect(retry).toBeEnabled();
    // Hold the native call open, so the cleanup is still running.
    await page.evaluate(() => window.__reminderHarness.holdSetEnabled());
    await retry.click();
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.held())).toBe(true);
    // The row is a genuinely disabled action, not a tap the hook swallows.
    await expect(retry).toBeDisabled();
    await page.evaluate(() => window.__reminderHarness.releaseSetEnabled());
    await expect(notice).toHaveCount(0);
    await expect(retry).toHaveCount(0);
});

test('the same slot asked for from Overview and the prompt is written once', async ({ page }) => {
    await launch(page);
    await page.evaluate(target => window.__reminderHarness.open([target]), targets[0]);
    await expect(review(page)).toContainText('08:00');
    await askForTheSameSlotTwice(page);
    // One dose is logged, and the prompt closes instead of reporting a
    // failure that never happened.
    await expect(review(page)).toHaveCount(0);
    expect(await records(page)).toHaveLength(1);
});

test('a dose write that fails for both asks stays retryable', async ({ page }) => {
    await launch(page);
    await page.evaluate(target => window.__reminderHarness.open([target]), targets[0]);
    await expect(review(page)).toContainText('08:00');
    await page.evaluate(() => window.__reminderHarness.failNextDoseWrite());
    await askForTheSameSlotTwice(page);
    await expect(review(page).getByRole('alert')).toContainText('Changes could not be saved');
    expect(await records(page)).toEqual([]);
    await review(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    expect(await records(page)).toHaveLength(1);
});

test('an unexpected Overview dose preparation failure is reported and can be retried', async ({ page }) => {
    await launch(page);
    const takeDose = page
        .getByRole('listitem')
        .filter({ hasText: '08:00' })
        .getByRole('button', { name: 'Took it', exact: true });
    await failDosePreparation(takeDose);
    const dialog = page.getByRole('status').filter({ hasText: 'Changes could not be saved' });
    await expect(dialog).toContainText('Changes could not be saved');
    expect(await records(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'OK', exact: true }).click();
    await takeDose.click();
    await expect.poll(async () => (await records(page)).length).toBe(1);
});

test('a reminder waits for the existing Overview prompt to relinquish Back and focus', async ({ page }) => {
    await launch(page, { reminders: true });
    await failDosePreparation(
        page.getByRole('listitem').filter({ hasText: '10:00' }).getByRole('button', { name: 'Took it', exact: true }),
    );
    const dialog = page.getByRole('status').filter({ hasText: 'Changes could not be saved' });
    const ok = dialog.getByRole('button', { name: 'OK', exact: true });
    await expect(ok).toBeFocused();

    await page.evaluate(target => window.__reminderHarness.open([target]), targets[0]);
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.pending())).toBe(0);
    await expect(ok).toBeFocused();
    await expect(review(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__reminderHarness.acknowledged)).toEqual([]);

    await page.evaluate(() => window.__reminderHarness.back());
    await expect(dialog).toHaveCount(0);
    await expect(review(page)).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.acknowledged)).toEqual([targets[0].token]);
    expect(await records(page)).toEqual([]);
});

test.describe('a daylight-saving gap that crosses midnight', () => {
    test.use({ timezoneId: 'America/Nuuk' });
    const logicalDay = '2026-03-28';
    const nextDay = '2026-03-29';
    const beforeGap = new Date('2026-03-29T00:30:00Z');
    const fixtureNow = new Date('2026-03-29T01:31:00Z');
    const shiftedPlan: PlanItem = {
        ...plan[0],
        timesPerDay: 1,
        schedule: [
            {
                everyDays: 1,
                timesPerDay: 1,
                effectiveOn: logicalDay,
                firstDay: logicalDay,
                clockTimes: ['23:30'],
            },
        ],
    };
    const shiftedUntimedPlan: PlanItem = {
        ...shiftedPlan,
        schedule: [
            ...shiftedPlan.schedule!,
            { everyDays: 1, timesPerDay: 1, effectiveOn: nextDay, firstDay: nextDay, clockTimes: [] },
        ],
    };
    const [rule] = scheduleDoseReminders('transfem', [shiftedPlan], [], fixtureNow.getTime());
    const target = {
        planKey: rule.planKey,
        day: civilDayNumber(logicalDay),
        minuteOfDay: rule.minuteOfDay,
        token: targets[0].token,
    };

    test('opens the shifted appointment and records it once after explicit confirmation', async ({ page }) => {
        const fixturePlan = [shiftedPlan];
        await launch(page, { reminders: true, fixtureNow, fixturePlan });
        await page.evaluate(target => window.__reminderHarness.open([target]), target);
        const take = review(page).getByRole('button', { name: 'Took it', exact: true });
        await expect(take).toBeVisible();
        expect(await records(page)).toEqual([]);
        await take.click();
        await expect(review(page)).toHaveCount(0);
        expect(await records(page)).toHaveLength(1);

        await page.evaluate(target => window.__reminderHarness.open([target]), { ...target, token: targets[1].token });
        await expect(review(page).getByRole('button', { name: 'OK', exact: true })).toBeVisible();
        await expect(take).toHaveCount(0);
        expect(await records(page)).toHaveLength(1);
    });

    for (const source of ['confirmation', 'manual entry'] as const) {
        test(`recognizes a ${source} saved on the previous civil date`, async ({ page }) => {
            const eventId = 'earlier-dose';
            const fixturePlan = [
                source === 'confirmation'
                    ? { ...shiftedPlan, outcomes: [{ slot: `${logicalDay}T23:30`, eventId }] }
                    : shiftedPlan,
            ];
            const fixtureEvents = [
                {
                    id: eventId,
                    route: shiftedPlan.route,
                    ester: shiftedPlan.ester,
                    doseMG: shiftedPlan.doseMG,
                    timeH: beforeGap.getTime() / 3_600_000,
                    extras: {},
                },
            ];
            await launch(page, { reminders: true, fixtureNow, fixturePlan, fixtureEvents });
            await page.evaluate(target => window.__reminderHarness.open([target]), target);
            await expect(review(page).getByRole('button', { name: 'OK', exact: true })).toBeVisible();
            await expect(review(page).getByRole('button', { name: 'Took it', exact: true })).toHaveCount(0);
            await expect
                .poll(() => page.evaluate(() => window.__reminderHarness.syncs[0]?.[0]?.excludedDays))
                .toContain(target.day);
            expect(await records(page)).toHaveLength(1);
        });
    }

    for (const first of ['timed', 'untimed'] as const) {
        test(`logs the carried and untimed doses independently when taking the ${first} dose first`, async ({
            page,
        }) => {
            await launch(page, { fixtureNow, fixturePlan: [shiftedUntimedPlan] });
            const timedRow = page.getByRole('listitem').filter({ hasText: '23:30' });
            const take = page.getByRole('button', { name: 'Took it', exact: true });
            const takeTimed = timedRow.getByRole('button', { name: 'Took it', exact: true });
            await expect(take).toHaveCount(2);
            await (first === 'timed' ? takeTimed : take.first()).click();
            await expect.poll(() => records(page)).toHaveLength(1);
            await expect(take).toHaveCount(1);
            await expect(takeTimed).toHaveCount(first === 'timed' ? 0 : 1);

            await page.clock.setFixedTime(new Date(fixtureNow.getTime() + 60_000));
            await take.click();
            await expect.poll(() => records(page)).toHaveLength(2);
            await expect(take).toHaveCount(0);
            await expect(timedRow).toContainText('Logged');
            await expect(page.getByRole('button', { name: /Done for today.*Edit dose/ })).toBeVisible();
            const timedDose = (await records(page))[first === 'timed' ? 0 : 1];
            const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]') as PlanItem[]);
            expect(saved[0].outcomes).toEqual([{ slot: `${logicalDay}T23:30`, eventId: timedDose.id }]);

            // Undo on today's row removes its own dose, even when the timed dose is newer.
            const undo = page.getByRole('button', { name: 'Undo', exact: true });
            await expect(undo).toHaveCount(2);
            await undo.first().click();
            await expect.poll(() => records(page)).toEqual([timedDose]);
            await expect(take).toHaveCount(1);
            await expect(takeTimed).toHaveCount(0);
        });
    }

    test('asks before logging an early weekly dose after taking the carried slot', async ({ page }) => {
        const weeklyPlan: PlanItem = {
            ...shiftedUntimedPlan,
            everyDays: 7,
            schedule: shiftedUntimedPlan.schedule!.map(revision => ({ ...revision, everyDays: 7 })),
        };
        await launch(page, { fixtureNow, fixturePlan: [weeklyPlan] });
        const timedRow = page.getByRole('listitem').filter({ hasText: '23:30' });
        await timedRow.getByRole('button', { name: 'Took it', exact: true }).click();
        await expect.poll(() => records(page)).toHaveLength(1);
        await expect(timedRow).toContainText('Logged');
        await page.getByRole('button', { name: 'Took it', exact: true }).click();
        await expect(page.getByText(/The plan has none today; the next is .*Log one now anyway/)).toBeVisible();
        expect(await records(page)).toHaveLength(1);
    });

    test('keeps the active untimed plan available beside the previous day’s skipped slot', async ({ page }) => {
        const skip = { slot: `${logicalDay}T23:30`, eventId: null };
        const fixturePlan = [{ ...shiftedUntimedPlan, outcomes: [skip] }];
        await launch(page, { fixtureNow, fixturePlan });
        const undoSkip = page.getByRole('button', { name: 'Undo skip', exact: true });
        await expect(undoSkip).toBeVisible();
        await page.getByRole('button', { name: 'Took it', exact: true }).click();
        await expect.poll(() => records(page)).toHaveLength(1);
        await expect(undoSkip).toBeVisible();
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]') as PlanItem[]);
        expect(saved[0].outcomes).toEqual([skip]);
    });

    test('exports the remaining old appointment before an edit takes effect', async ({ page }) => {
        const fixturePlan = [
            {
                ...shiftedPlan,
                schedule: [
                    ...shiftedPlan.schedule!,
                    { everyDays: 1, timesPerDay: 1, effectiveOn: nextDay, firstDay: nextDay, clockTimes: ['08:00'] },
                ],
            },
        ];
        await launch(page, { fixtureNow: beforeGap, fixturePlan });
        await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: /Remind me in my calendar/ }).click();
        const ics = await readFile(await (await download).path(), 'utf8');
        expect(ics).toContain('DTSTART:20260328T233000');
        expect(ics).toContain('DTSTART:20260329T080000');
    });
});

async function failDosePreparation(takeDose: Locator) {
    await takeDose.evaluate((button: HTMLButtonElement) => {
        const randomUUID = crypto.randomUUID;
        crypto.randomUUID = () => {
            throw new Error('Synthetic dose preparation failure');
        };
        try {
            button.click();
        } finally {
            crypto.randomUUID = randomUUID;
        }
    });
}

/**
 * The Overview row and the reminder prompt ask for one and the same slot.
 * Both presses land in the same task, so the second ask finds the first
 * write still running, which is the case the app has to get right.
 */
async function askForTheSameSlotTwice(page: Page) {
    await page.evaluate(() => {
        const buttonNamed = (scope: Element, name: string) =>
            Array.from(scope.querySelectorAll('button')).find(button => button.textContent?.trim() === name);
        const prompt = document.querySelector('section[aria-label="Dose reminders"]');
        const row = Array.from(document.querySelectorAll('li')).find(item =>
            Array.from(item.querySelectorAll('.tabular-nums')).some(cell => cell.textContent?.trim() === '08:00'),
        );
        if (!prompt || !row) throw new Error('The reminder prompt and the Overview row are missing');
        const fromOverview = buttonNamed(row, 'Took it');
        const fromPrompt = buttonNamed(prompt, 'Took it');
        if (!fromOverview || !fromPrompt) throw new Error('Both "Took it" buttons are missing');
        if (fromOverview.disabled || fromPrompt.disabled) throw new Error('A "Took it" button is disabled');
        fromOverview.click();
        fromPrompt.click();
    });
}

test.describe('deleting a plan on Android', () => {
    const persistedPlan = (page: Page) =>
        page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]') as { id: string }[]);
    const scheduleSizes = (page: Page) =>
        page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length));

    /** Opens the real Plan screen and confirms deletion of the synthetic 2 mg plan. */
    async function deleteTestPlan(page: Page) {
        await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
        const row = page.locator('button[aria-expanded="false"]:not([aria-haspopup])').filter({ hasText: /2 mg/ });
        await expect(row).toHaveCount(1);
        await row.click();
        const selected = page.locator('button[aria-expanded="true"]:not([aria-haspopup])').filter({ hasText: /2 mg/ });
        await selected.locator('..').getByRole('button', { name: 'Delete', exact: true }).click();
        const prompt = page.locator('[data-prompt="confirm"]');
        await expect(prompt).toBeVisible();
        await prompt.getByRole('button', { name: 'Delete', exact: true }).click();
    }

    test('waits for cancellation before deleting the plan and replacing its schedule', async ({ page }) => {
        await launch(page, { reminders: true, planCancellation: 'hold' });
        await expect.poll(() => scheduleSizes(page)).toEqual([2]);
        const [recordRevision] = await page.evaluate(() => window.__reminderHarness.scheduleRevisions);
        expect(Number.isSafeInteger(recordRevision)).toBe(true);
        await deleteTestPlan(page);
        await expect
            .poll(() => page.evaluate(() => window.__reminderHarness.cancelPlans))
            .toEqual([{ planKey: targets[0].planKey, recordRevision }]);
        expect(await persistedPlan(page)).toHaveLength(1);
        expect(await scheduleSizes(page)).toEqual([2]);

        await page.evaluate(() => window.__reminderHarness.releaseCancelPlan());
        await expect.poll(() => persistedPlan(page)).toEqual([]);
        await expect.poll(() => scheduleSizes(page)).toEqual([2, 0]);
        expect(await page.evaluate(() => window.__reminderHarness.scheduleRevisions)).toEqual([
            recordRevision,
            Number(recordRevision) + 1,
        ]);
    });

    test('keeps the plan and reports a failed cancellation', async ({ page }) => {
        await launch(page, { reminders: true, planCancellation: 'reject' });
        await expect.poll(() => scheduleSizes(page)).toEqual([2]);
        await deleteTestPlan(page);
        await expect(page.getByRole('alert').filter({ hasText: 'Changes could not be saved' })).toBeVisible();
        expect(await page.evaluate(() => window.__reminderHarness.cancelPlans)).toHaveLength(1);
        expect(await persistedPlan(page)).toHaveLength(1);
        expect(await scheduleSizes(page)).toEqual([2]);
    });

    test('resyncs the still-saved plan at the same revision after a failed deletion', async ({ page }) => {
        await launch(page, { reminders: true, failPlanWrite: true });
        await expect.poll(() => scheduleSizes(page)).toEqual([2]);
        const [recordRevision] = await page.evaluate(() => window.__reminderHarness.scheduleRevisions);
        await deleteTestPlan(page);
        await expect(page.getByRole('alert').filter({ hasText: 'Changes could not be saved' })).toBeVisible();
        expect(await persistedPlan(page)).toEqual([expect.objectContaining({ id: plan[0].id })]);
        await expect
            .poll(() => page.evaluate(() => window.__reminderHarness.releasedPlans))
            .toEqual([{ planKey: targets[0].planKey, cancellationToken: 'synthetic-plan-cancellation' }]);
        await expect.poll(() => scheduleSizes(page)).toEqual([2, 2]);
        expect(await page.evaluate(() => window.__reminderHarness.scheduleRevisions)).toEqual([
            recordRevision,
            recordRevision,
        ]);
    });

    test('refreshing records completes a cancellation release that previously failed', async ({ page }) => {
        await launch(page, { reminders: true, failPlanWrite: true, failCancellationReleaseOnce: true });
        await expect.poll(() => scheduleSizes(page)).toEqual([2]);
        const [recordRevision] = await page.evaluate(() => window.__reminderHarness.scheduleRevisions);
        await deleteTestPlan(page);
        const alert = page.getByRole('alert').filter({ hasText: 'Changes could not be saved' });
        await expect(alert).toBeVisible();
        expect(await persistedPlan(page)).toHaveLength(1);
        const releases = () => page.evaluate(() => window.__reminderHarness.releasedPlans);
        const cancellation = { planKey: targets[0].planKey, cancellationToken: 'synthetic-plan-cancellation' };
        expect(await releases()).toEqual([cancellation]);

        await alert.getByRole('button', { name: 'Refresh records', exact: true }).click();
        await expect.poll(releases).toEqual([cancellation, cancellation]);
        await expect(alert).toHaveCount(0);
        await expect.poll(() => scheduleSizes(page)).toEqual([2, 2]);
        expect(await page.evaluate(() => window.__reminderHarness.scheduleRevisions)).toEqual([
            recordRevision,
            recordRevision,
        ]);
    });

    test('keeps the other schedule when resync after a failed deletion also fails', async ({ page }) => {
        const control: PlanItem = { ...plan[0], id: 'synthetic-control-plan', doseMG: 1 };
        await launch(page, {
            reminders: true,
            failPlanWrite: true,
            failPlanResync: true,
            fixturePlan: [...plan, control],
        });
        await expect.poll(() => scheduleSizes(page)).toEqual([4]);
        await deleteTestPlan(page);
        await openReminders(page);
        const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
        await expect(retry).toBeVisible();
        expect(await scheduleSizes(page)).toEqual([4, 4]);
        await retry.click();
        await expect(retry).toBeHidden();
        expect(await scheduleSizes(page)).toEqual([4, 4, 4]);
    });

    test('keeps the other schedule when a resync fails after refreshing records', async ({ page }) => {
        const control: PlanItem = { ...plan[0], id: 'synthetic-control-plan', doseMG: 1 };
        await launch(page, {
            reminders: true,
            failPlanWrite: true,
            failCancellationReleaseOnce: true,
            failPlanResync: true,
            scheduleErrors: ['REMINDERS_INCOMPLETE'],
            fixturePlan: [...plan, control],
        });
        await expect.poll(() => scheduleSizes(page)).toEqual([4]);
        await deleteTestPlan(page);
        const alert = page.getByRole('alert').filter({ hasText: 'Changes could not be saved' });
        await alert.getByRole('button', { name: 'Refresh records', exact: true }).click();
        await expect.poll(() => page.evaluate(() => window.__reminderHarness.releasedPlans.length)).toBe(2);
        await openReminders(page);
        const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
        const partial = page.getByRole('status').filter({ hasText: 'Some reminders couldn’t be scheduled' });
        await expect(retry).toBeVisible();
        await expect(partial).toBeVisible();
        expect(await scheduleSizes(page)).toEqual([4, 4]);
        await retry.click();
        await expect(retry).toBeHidden();
        await expect(partial).toBeHidden();
        expect(await scheduleSizes(page)).toEqual([4, 4, 4]);
    });

    test('a different schedule that Android is recovering drops the old partial warning', async ({ page }) => {
        const control: PlanItem = { ...plan[0], id: 'synthetic-control-plan', doseMG: 1 };
        await launch(page, {
            reminders: true,
            scheduleErrors: ['REMINDERS_INCOMPLETE', 'REMINDERS_RECOVERING'],
            fixturePlan: [...plan, control],
        });
        await openReminders(page);
        const partial = page.getByRole('status').filter({ hasText: 'Some reminders couldn’t be scheduled' });
        await expect(partial).toBeVisible();
        await page.getByRole('button', { name: 'Overview', exact: true }).click();
        await deleteTestPlan(page);
        await expect.poll(() => scheduleSizes(page)).toEqual([4, 2]);
        await openReminders(page);
        await expect(page.getByRole('button', { name: 'Retry reminders', exact: true })).toBeVisible();
        await expect(partial).toHaveCount(0);
    });

    test('failed overlapping submissions still clear stale rules when Android accepted only the old schedule', async ({
        page,
    }) => {
        const control: PlanItem = { ...plan[0], id: 'synthetic-control-plan', doseMG: 1 };
        await launch(page, {
            reminders: true,
            recovering: true,
            holdChangedScheduleWrites: true,
            fixturePlan: [...plan, control],
        });
        await expect.poll(() => scheduleSizes(page)).toEqual([4]);
        await deleteTestPlan(page);
        await expect.poll(() => scheduleSizes(page)).toEqual([4, 2]);
        await openReminders(page);
        const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
        await retry.click();
        await expect.poll(() => scheduleSizes(page)).toEqual([4, 2, 2]);
        await page.evaluate(() => window.__reminderHarness.failChangedScheduleWrites());
        await expect.poll(() => scheduleSizes(page)).toEqual([4, 2, 2, 0]);
    });

    test('settles cancellation at the next revision even when the deleted plan had no dose times', async ({ page }) => {
        const untimed: PlanItem = { ...plan[0], id: 'synthetic-untimed-plan', schedule: undefined };
        await launch(page, { reminders: true, planCancellation: 'hold', fixturePlan: [untimed] });
        await expect.poll(() => scheduleSizes(page)).toEqual([0]);
        const [recordRevision] = await page.evaluate(() => window.__reminderHarness.scheduleRevisions);
        expect(Number.isSafeInteger(recordRevision)).toBe(true);
        await deleteTestPlan(page);
        await expect.poll(() => page.evaluate(() => window.__reminderHarness.cancelPlans.length)).toBe(1);
        expect(await persistedPlan(page)).toHaveLength(1);
        await page.evaluate(() => window.__reminderHarness.releaseCancelPlan());
        await expect.poll(() => persistedPlan(page)).toEqual([]);
        await expect.poll(() => scheduleSizes(page)).toEqual([0, 0]);
        expect(await page.evaluate(() => window.__reminderHarness.scheduleRevisions)).toEqual([
            recordRevision,
            Number(recordRevision) + 1,
        ]);
    });
});
