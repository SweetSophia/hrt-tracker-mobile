import { expect, test } from '@playwright/test';

test('a skipped animation is quiet and a failed native update reports its original error once', async ({ page }) => {
    test.setTimeout(12_000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.route('**/view-move-probe', route =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>View move probe</title>' }),
    );
    await page.goto('/view-move-probe');
    const observed = await page.evaluate(async () => {
        const moduleUrl = '/src/motion/viewMove.ts';
        const { runViewMove }: typeof import('../src/motion/viewMove') = await import(moduleUrl);
        const rejections: string[] = [];
        const failures: string[] = [];
        const views: string[] = [];
        window.addEventListener('error', event => {
            failures.push(String(event.error));
            event.preventDefault();
        });
        window.addEventListener('unhandledrejection', event => {
            rejections.push(String(event.reason));
            event.preventDefault();
        });
        runViewMove('push', () => views.push('settings'));
        runViewMove('none', () => views.push('overview'));
        await new Promise<void>(resolve => {
            runViewMove('push', () => {
                resolve();
                throw new Error('Synthetic view update failed');
            });
        });
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return { rejections, failures, views };
    });
    expect(observed.views).toEqual(['settings', 'overview']);
    expect(observed.rejections).toEqual([]);
    expect(observed.failures).toEqual(['Error: Synthetic view update failed']);
});
