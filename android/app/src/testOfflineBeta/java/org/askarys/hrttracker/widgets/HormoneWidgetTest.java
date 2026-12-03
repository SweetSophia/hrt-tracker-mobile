package org.askarys.hrttracker.widgets;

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
        assertFalse(HormoneWidgetGraph.fits(180, 56));
        assertFalse(HormoneWidgetGraph.fits(110, 150));
        assertTrue(HormoneWidgetGraph.fits(180, 110));
    }
}
