package org.askarys.hrttracker.widgets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public final class HormoneWidgetTest {
    @Test public void freshnessRejectsOldAndFutureEstimates() {
        long now = 12 * 60 * 60_000L;
        assertTrue(HormoneWidgetProvider.fresh(now, now));
        assertTrue(HormoneWidgetProvider.fresh(now - 59 * 60_000L, now));
        assertFalse(HormoneWidgetProvider.fresh(now - 60 * 60_000L, now));
        assertFalse(HormoneWidgetProvider.fresh(now + 1, now));
    }

    @Test public void graphNeedsBothWidthAndHeight() {
        assertFalse(HormoneWidgetGraph.fits(210, 164));
        assertFalse(HormoneWidgetGraph.fits(180, 220));
        assertTrue(HormoneWidgetGraph.fits(200, 206));
    }

    @Test public void onlyFreshModelReadingsScheduleARefresh() {
        long readingTime = 12 * 60 * 60_000L;
        long expiresAt = readingTime + 60 * 60_000L;
        assertEquals(expiresAt, HormoneWidgetProvider.expiryFor(readingTime, expiresAt - 1, false));
        assertEquals(Long.MAX_VALUE, HormoneWidgetProvider.expiryFor(readingTime, expiresAt, false));
        assertEquals(Long.MAX_VALUE, HormoneWidgetProvider.expiryFor(readingTime, readingTime, true));
    }

    @Test public void automaticFollowsModeButAnExplicitSourceDoesNot() {
        var auto = HormoneWidgetOptions.Source.AUTOMATIC;
        assertEquals(HormoneWidgetOptions.Source.ESTRADIOL, auto.resolve("transfem"));
        assertEquals(HormoneWidgetOptions.Source.TESTOSTERONE, auto.resolve("transmasc"));
        var blocker = HormoneWidgetOptions.Source.CYPROTERONE;
        assertEquals(blocker, blocker.resolve("transmasc"));
        assertFalse(blocker.availableIn("transmasc"));
        assertTrue(blocker.availableIn("transfem"));
        assertTrue(HormoneWidgetOptions.Source.ESTRADIOL_LAB.availableIn("transmasc"));
    }

    @Test public void savedThemesAcceptTheFourDoseStylesAndDefaultSafely() {
        for (String theme : HormoneWidgetOptions.THEMES) {
            assertEquals(theme, HormoneWidgetOptions.normalizeTheme(theme));
        }
        assertEquals(HormoneWidgetOptions.DEFAULT_THEME, HormoneWidgetOptions.normalizeTheme("invalid"));
    }
}
