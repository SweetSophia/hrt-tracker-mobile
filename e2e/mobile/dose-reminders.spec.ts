import { expect, test, type Page } from '@playwright/test';
import { Ester, Route } from '../../src/domain/types';
import type { DoseReminderRule, DoseReminderTarget } from '../../src/platform/contracts/doseReminders';
import { reminderDay, scheduleDoseReminders } from '../../src/utils/doseReminders';
import { draftToItem, freshDraft } from '../../src/utils/plan';
import { baseStorage, seedStorage, type DoseEventFixture } from '../helpers';

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

const now = new Date('2026-11-23T12:00:00Z');
const plan = [
    draftToItem(
        { ...freshDraft(Route.oral, Ester.E2), freq: 'd2', firstDay: '2026-11-23', clockTimes: ['08:00', '10:00'] },
        'synthetic-reminder-plan',
        undefined,
        now.getTime(),
    )!,
];
const targets = scheduleDoseReminders('transfem', plan, [], now.getTime()).map(({ planKey, minuteOfDay }) => ({
    planKey,
    minuteOfDay,
    day: reminderDay(now.getTime()),
}));

interface ReminderHarness {
    open(targets: DoseReminderTarget[]): void;
    pending(): number;
    listening(): boolean;
    failNextDoseWrite(): void;
    syncs: DoseReminderRule[][];
}

declare global {
    interface Window {
        __reminderHarness: ReminderHarness;
    }
}

function installBridge(recovering: boolean) {
    const queue: DoseReminderTarget[] = [];
    const listeners = new Map<string, { event: string; notify: (data: object) => void }>();
    let id = 0;
    let failWrite = false;
    const harness: ReminderHarness = {
        open(targets) {
            queue.push(...targets);
            for (const { event, notify } of listeners.values()) {
                if (event === 'reminderOpen') notify({});
            }
        },
        pending: () => queue.length,
        listening: () => Array.from(listeners.values()).some(listener => listener.event === 'reminderOpen'),
        failNextDoseWrite: () => {
            failWrite = true;
        },
        syncs: [],
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
        if (key === 'hrt-events' && failWrite) {
            failWrite = false;
            throw new DOMException('Synthetic dose write failure', 'AbortError');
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
                        ...['takeOpen', 'getStatus', 'syncSchedule'].map(name => ({ name, rtype: 'promise' })),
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
                options: { callbackId: string; rules: DoseReminderRule[] },
            ) => {
                if (method === 'removeListener') listeners.delete(options.callbackId);
                else if (method === 'takeOpen') return { target: queue.shift() ?? null };
                else if (method === 'getStatus')
                    return { enabled: true, notificationsAllowed: true, exactAlarmsAllowed: true };
                else if (method === 'syncSchedule') {
                    harness.syncs.push(options.rules);
                    if (recovering) {
                        recovering = false;
                        throw Object.assign(new Error('Synthetic Android recovery'), { code: 'REMINDERS_RECOVERING' });
                    }
                } else throw new Error(`Unexpected bridge call ${method}`);
            },
        },
    });
}

async function launch(page: Page, options: { intro?: boolean; recovering?: boolean } = {}) {
    await page.clock.setFixedTime(now);
    await seedStorage(
        page.context(),
        baseStorage({ 'hrt-plan': JSON.stringify(plan), 'app-onboarded': String(!options.intro) }),
    );
    await page.addInitScript(installBridge, options.recovering ?? false);
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.listening())).toBe(true);
}

const review = (page: Page) => page.getByRole('region', { name: 'Dose reminders' });
const records = (page: Page) =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]') as DoseEventFixture[]);

test('notification targets wait through the intro and each can be confirmed separately', async ({ page }) => {
    await launch(page, { intro: true });
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    await expect(skip).toBeVisible();
    await page.evaluate(pending => window.__reminderHarness.open(pending), targets);
    await expect.poll(() => page.evaluate(() => window.__reminderHarness.pending())).toBe(0);
    expect(await records(page)).toEqual([]);
    await skip.click();
    await expect(review(page)).toContainText('08:00');
    await review(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(review(page)).toContainText('10:00');
    expect(await records(page)).toEqual([]);
    await review(page).getByRole('button', { name: 'Took it', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    expect(await records(page)).toHaveLength(1);
});

test('a failed dose write keeps the review open and retry logs exactly one dose', async ({ page }) => {
    await launch(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.evaluate(target => {
        window.__reminderHarness.failNextDoseWrite();
        window.__reminderHarness.open([target]);
    }, targets[0]);
    await review(page).getByRole('button', { name: 'Took it', exact: true }).click();
    await expect(review(page).getByRole('alert')).toContainText('Changes could not be saved');
    expect(await records(page)).toEqual([]);
    await review(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    expect(await records(page)).toHaveLength(1);
});

test('native recovery retains the submitted rules and offers retry', async ({ page }) => {
    await launch(page, { recovering: true });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    const retry = page.getByRole('button', { name: 'Retry reminders', exact: true });
    await expect(retry).toBeVisible();
    const syncs = () => page.evaluate(() => window.__reminderHarness.syncs.map(rules => rules.length));
    expect(await syncs()).toEqual([2]);
    await retry.click();
    await expect.poll(syncs).toEqual([2, 2]);
    await expect(retry).toHaveCount(0);
});
