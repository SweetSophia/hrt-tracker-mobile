import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { Ester, Route } from '../../src/domain/types';
import type { DoseWidgetSnapshot } from '../../src/platform/contracts/doseWidgets';
import { widgetKey, type DoseWidgetAction } from '../../src/utils/doseWidgets';
import type { PlanItem } from '../../src/utils/plan';
import { baseStorage, readStorage, seedStorage } from '../helpers';

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

const day = '2026-11-23';
const plan: PlanItem = {
    id: 'synthetic-widget-plan',
    route: Route.oral,
    ester: Ester.E2,
    doseMG: 2,
    extras: {},
    everyDays: 1,
    timesPerDay: 2,
    schedule: [{ everyDays: 1, timesPerDay: 2, effectiveOn: day, firstDay: day, clockTimes: ['08:00', '10:00'] }],
};
const firstReview: DoseWidgetAction = {
    token: 'first-widget-review',
    key: widgetKey('transfem', plan),
    slot: `${day}T08:00`,
    kind: 'review',
};

interface WidgetHarness {
    enqueue(action: DoseWidgetAction): void;
    publications: number;
    unexpectedCalls: string[];
    taken: string[];
    finished: { token: string; returnToLauncher: boolean }[];
}

declare global {
    interface Window {
        __widgetHarness: WidgetHarness;
    }
}

function installBridge(startup: DoseWidgetAction[]) {
    const queue = [...startup];
    let claimed: string | null = null;
    const listeners = new Map<string, { plugin: string; event: string; notify: (data: object) => void }>();
    let nextListener = 0;
    const harness: WidgetHarness = {
        publications: 0,
        unexpectedCalls: [],
        taken: [],
        finished: [],
        enqueue(action) {
            queue.push(action);
            for (const { event, notify } of listeners.values()) {
                if (event === 'widgetAction') notify({});
            }
        },
    };
    const unexpected = (call: string): never => {
        harness.unexpectedCalls.push(call);
        throw new Error(`Unexpected bridge call ${call}`);
    };
    const listenerMethods = [
        { name: 'addListener', rtype: 'callback' },
        { name: 'removeListener', rtype: 'promise' },
    ];
    Object.assign(window, {
        androidBridge: {},
        __widgetHarness: harness,
        Capacitor: {
            PluginHeaders: [
                {
                    name: 'App',
                    methods: [
                        ...listenerMethods,
                        { name: 'getState', rtype: 'promise' },
                        { name: 'minimizeApp', rtype: 'promise' },
                    ],
                },
                {
                    name: 'HrtDoseWidgets',
                    methods: [
                        ...listenerMethods,
                        ...['publish', 'takeAction', 'finishAction'].map(name => ({ name, rtype: 'promise' })),
                    ],
                },
            ],
            nativeCallback: (
                plugin: string,
                method: string,
                { eventName }: { eventName: string },
                notify: (data: object) => void,
            ) => {
                const eventAllowed =
                    (plugin === 'App' && ['backButton', 'appStateChange', 'appUrlOpen'].includes(eventName)) ||
                    (plugin === 'HrtDoseWidgets' && eventName === 'widgetAction');
                if (method !== 'addListener' || !eventAllowed) unexpected(`${plugin}.${method}(${eventName})`);
                const id = String(++nextListener);
                listeners.set(id, { plugin, event: eventName, notify });
                return id;
            },
            nativePromise: async (
                plugin: string,
                method: string,
                input: {
                    callbackId: string;
                    eventName: string;
                    token: string;
                    returnToLauncher: boolean;
                    snapshot?: DoseWidgetSnapshot;
                },
            ) => {
                const call = `${plugin}.${method}`;
                switch (call) {
                    case 'App.removeListener':
                    case 'HrtDoseWidgets.removeListener': {
                        const listener = listeners.get(input.callbackId);
                        if (listener?.plugin !== plugin || listener.event !== input.eventName) unexpected(call);
                        listeners.delete(input.callbackId);
                        return;
                    }
                    case 'App.getState':
                        return { isActive: true };
                    case 'App.minimizeApp':
                        return;
                    case 'HrtDoseWidgets.publish':
                        if (!Array.isArray(input.snapshot?.items) || !input.snapshot.labels) unexpected(call);
                        harness.publications++;
                        return;
                    case 'HrtDoseWidgets.takeAction': {
                        const action = claimed === null ? (queue[0] ?? null) : null;
                        if (action) {
                            claimed = action.token;
                            harness.taken.push(action.token);
                        }
                        return { action };
                    }
                    case 'HrtDoseWidgets.finishAction':
                        if (typeof input.token !== 'string' || typeof input.returnToLauncher !== 'boolean')
                            unexpected(call);
                        if (input.token === claimed) {
                            queue.shift();
                            claimed = null;
                        }
                        harness.finished.push({ token: input.token, returnToLauncher: input.returnToLauncher });
                        return;
                    default:
                        return unexpected(call);
                }
            },
        },
    });
}

async function start(page: Page, context: BrowserContext, startup: DoseWidgetAction[] = [], onboarded = true) {
    await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
    await seedStorage(
        context,
        baseStorage({ 'hrt-mode': 'transfem', 'hrt-plan': JSON.stringify([plan]), 'app-onboarded': String(onboarded) }),
    );
    await context.addInitScript(installBridge, startup);
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.__widgetHarness.publications)).toBeGreaterThan(0);
}

test.afterEach(async ({ page }) => {
    expect(await page.evaluate(() => window.__widgetHarness.unexpectedCalls)).toEqual([]);
});

const review = (page: Page) => page.getByRole('region', { name: 'Review dose', exact: true });
const enqueue = (page: Page, action: DoseWidgetAction) =>
    page.evaluate(action => window.__widgetHarness.enqueue(action), action);
const finished = (page: Page) => page.evaluate(() => window.__widgetHarness.finished);

test('the widget review retains the edited time across tabs and initializes a new token from its default', async ({
    page,
    context,
}) => {
    await start(page, context, [firstReview]);
    await expect(review(page)).toBeFocused();
    const time = review(page).getByLabel('Time you took it');
    await expect(time).toHaveValue('08:00');
    await time.fill('09:17');

    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    const overview = page.getByRole('button', { name: 'Overview', exact: true });
    await settings.click();
    await expect(settings).toHaveAttribute('aria-current', 'page');
    await expect(time).toHaveValue('09:17');
    await overview.click();
    await expect(overview).toHaveAttribute('aria-current', 'page');
    await expect(time).toHaveValue('09:17');
    await review(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => finished(page)).toEqual([{ token: firstReview.token, returnToLauncher: false }]);

    await enqueue(page, { ...firstReview, token: 'next-widget-review' });
    await expect(review(page)).toBeFocused();
    await expect(time).toHaveValue('08:00');
});

test('stale widget actions update the same live region across navigation and repeated notices', async ({
    page,
    context,
}) => {
    await start(page, context, [firstReview]);
    await expect(review(page)).toBeFocused();
    const emptyStatusRegions = await page.getByRole('status').filter({ hasText: /^$/ }).elementHandles();
    await review(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => finished(page)).toHaveLength(1);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const staleAction = { ...firstReview, key: 'missing-plan', token: 'stale-widget-review' };
    await enqueue(page, staleAction);
    const message = 'This scheduled dose has changed. Check Overview for its current status.';
    const liveRegion = page.getByRole('status').filter({ hasText: message });
    await expect(liveRegion).toHaveText(message);
    expect(await liveRegion.evaluate((region, previous) => previous.includes(region), emptyStatusRegions)).toBe(true);

    const previousMessage = await liveRegion.getByText(message).elementHandle();
    await enqueue(page, { ...staleAction, token: 'repeated-stale-widget-review' });
    await expect.poll(() => finished(page)).toHaveLength(3);
    const repeatedMessage = liveRegion.getByText(message);
    await expect(repeatedMessage).toBeVisible();
    expect(await repeatedMessage.evaluate((message, previous) => message === previous, previousMessage)).toBe(false);
    expect(await liveRegion.evaluate((region, previous) => previous.includes(region), emptyStatusRegions)).toBe(true);
});

test('the widget action taken during onboarding resumes when onboarding finishes', async ({ page, context }) => {
    await start(page, context, [firstReview], false);
    await expect(page.getByRole('heading', { name: 'Hello there' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__widgetHarness.taken)).toEqual([firstReview.token]);
    await expect(review(page)).toHaveCount(0);
    expect(await finished(page)).toEqual([]);

    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(review(page)).toBeFocused();
    await expect(review(page).getByLabel('Time you took it')).toHaveValue('08:00');
    await review(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => finished(page)).toEqual([{ token: firstReview.token, returnToLauncher: false }]);
});

test('a widget transaction failure updates an alert region that was present before submitting', async ({
    page,
    context,
}) => {
    await start(page, context, [firstReview]);
    await expect(review(page)).toBeFocused();
    const emptyAlertRegions = await page.getByRole('alert').filter({ hasText: /^$/ }).elementHandles();
    // This valid concurrent edit changes the expected revision only the commit checks.
    const editedPlan = [{ ...plan, doseMG: 3 }];
    expect(await readStorage(page, 'hrt-plan')).toEqual([plan]);
    await page.evaluate(items => localStorage.setItem('hrt-plan', JSON.stringify(items)), editedPlan);
    await review(page).getByRole('button', { name: 'Log dose', exact: true }).click();

    await expect.poll(() => finished(page)).toEqual([{ token: firstReview.token, returnToLauncher: false }]);
    await expect
        .poll(() => Promise.all(emptyAlertRegions.map(region => region.textContent())))
        .toContain(
            'Changes could not be saved. The last confirmed records are still shown. Refresh records and try again.',
        );
    expect(await readStorage(page, 'hrt-plan')).toEqual(editedPlan);
    expect((await readStorage<unknown[]>(page, 'hrt-events')) ?? []).toEqual([]);
});

test('a rejected time focuses the input and updates its existing error region', async ({ page, context }) => {
    await start(page, context, [firstReview]);
    const form = review(page);
    await expect(form).toBeFocused();
    const time = form.getByLabel('Time you took it');
    const error = form.getByRole('alert', { includeHidden: true });
    const original = await error.elementHandle({ timeout: 2_000 });
    await time.fill('');
    await form.getByRole('button', { name: 'Log dose', exact: true }).click();
    await expect(time).toBeFocused();
    await expect(time).toHaveAttribute('aria-invalid', 'true');
    await expect(time).toHaveAccessibleDescription(/Enter a time/);
    expect(await original.textContent()).toMatch(/Enter a time/);
    await time.fill('09:17');
    await expect(error).toBeEmpty();
    expect(await finished(page)).toEqual([]);
});
