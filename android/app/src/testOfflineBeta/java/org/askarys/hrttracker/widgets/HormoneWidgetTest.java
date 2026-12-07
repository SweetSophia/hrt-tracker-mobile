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
        assertFalse(HormoneWidgetGraph.fits(210, 225));
        assertFalse(HormoneWidgetGraph.fits(199, 226));
        assertTrue(HormoneWidgetGraph.fits(200, 226));
    }

    @Test public void graphTrendTreatsVisuallyFlatDriftAsUnchanged() {
        assertEquals(0, HormoneWidgetGraph.trend(0.5, 0.5));
        assertEquals(0, HormoneWidgetGraph.trend(0.505, 0.495));
        assertEquals(0, HormoneWidgetGraph.trend(0.495, 0.505));
        assertEquals(0, HormoneWidgetGraph.trend(0.519, 0.481));
        assertEquals(1, HormoneWidgetGraph.trend(0.0, 1.0));
        assertEquals(-1, HormoneWidgetGraph.trend(1.0, 0.0));
        assertEquals(1, HormoneWidgetGraph.trend(0.45, 0.55));
        assertEquals(-1, HormoneWidgetGraph.trend(0.55, 0.45));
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
