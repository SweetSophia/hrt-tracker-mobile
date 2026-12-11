import { expect, test } from '@playwright/test';
import { EN_BASE } from '../../src/i18n/locales/en';
import { baseStorage, gotoApp, seedStorage } from '../helpers';

const modelContext = EN_BASE['history.past.model_context'];
const timingContext = EN_BASE['history.past.reconstructed_context'];

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

test('raw lab comparisons disclose earlier reconstructed model inputs separately from dose timing', async ({
    context,
    page,
}) => {
    const drawH = Date.parse('2026-03-04T12:00:00Z') / 3_600_000;
    const oral = { route: 'oral', ester: 'E2', doseMG: 2, extras: {} };
    const reconstructed = { reconstructedBatchId: 'synthetic-batch' };
    await page.clock.setFixedTime(new Date('2026-03-04T14:00:00Z'));
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([
                { ...oral, id: 'later-oral', timeH: drawH - 2 },
                {
                    ...reconstructed,
                    id: 'earlier-patch',
                    timeH: drawH - 10,
                    route: 'patchApply',
                    ester: 'E2',
                    doseMG: 0,
                    extras: { releaseRateUGPerDay: 100, patchWearH: 84 },
                },
                { ...oral, id: 'earlier-oral', timeH: drawH - 26 },
                { ...oral, ...reconstructed, id: 'unmodeled', route: 'injection', timeH: drawH - 30 },
                { ...oral, ...reconstructed, id: 'other-hormone', route: 'injection', ester: 'TE', timeH: drawH - 29 },
            ]),
            'hrt-lab-results': JSON.stringify([
                { id: 'after-oral', timeH: drawH, concValue: 150, unit: 'pg/ml' },
                { id: 'after-patch', timeH: drawH - 6, concValue: 140, unit: 'pg/ml' },
                { id: 'before-patch', timeH: drawH - 24, concValue: 130, unit: 'pg/ml' },
            ]),
        }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'Labs', exact: true }).click();

    const afterOral = page.getByRole('button', { name: /^150 pg\/mL/ });
    await expect(afterOral).toContainText('Raw model');
    await expect(afterOral).toContainText('2 h after dose');
    await expect(afterOral).not.toContainText(timingContext);
    await expect(afterOral.getByText(modelContext, { exact: true })).toBeVisible();

    const afterPatch = page.getByRole('button', { name: /^140 pg\/mL/ });
    await expect(afterPatch).toContainText('4 h after dose');
    await expect(afterPatch).toContainText(timingContext);

    const beforePatch = page.getByRole('button', { name: /^130 pg\/mL/ });
    await expect(beforePatch).toContainText('Raw model');
    await expect(beforePatch.getByText(modelContext, { exact: true })).toHaveCount(0);
});
