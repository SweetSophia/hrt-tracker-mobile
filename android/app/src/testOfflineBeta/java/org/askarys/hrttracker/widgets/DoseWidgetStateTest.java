package org.askarys.hrttracker.widgets;

import static org.junit.Assert.*;

import org.junit.Test;

public class DoseWidgetStateTest {
    @Test
    public void delayedLauncherTapOpensReviewForTheSameOccurrence() {
        assertEquals("log", DoseWidgetState.primary("pending", 70, 80, 200, 0, true));
        assertEquals("upcoming", DoseWidgetState.primary("pending", 70, 80, 200, 0, false));
        assertEquals("upcoming", DoseWidgetState.primary("scheduled", 70, 80, 200, 75, true));
        assertEquals("log", DoseWidgetState.primary("pending", 80, 80, 200, 0, true));
        assertEquals("review", DoseWidgetState.primary("pending", 200, 80, 200, 0, true));
        assertEquals("log", DoseWidgetState.primary("pending", 201, 200, 0, 0, true));
        assertEquals("logged", DoseWidgetState.primary("logged", 201, 80, 200, 0, true));
        assertNull(DoseWidgetState.action("log", "logged", true, null, "saved"));
        assertEquals("review", DoseWidgetState.action("log", "review", false, null, null));
        assertNull(DoseWidgetState.action("undo", "logged", true, "old", "new"));
        assertNull(DoseWidgetState.action("undo", "logged", false, "new", "new"));
        assertEquals("edit", DoseWidgetState.action("edit", "logged", false, "new", "new"));
    }

    @Test
    public void normalizesTileThemesAndDefaultsLegacyBindingsToLight() {
        assertEquals(DoseWidgetAppearance.LIGHT, DoseWidgetAppearance.normalizeTheme(null));
        assertEquals(DoseWidgetAppearance.LIGHT, DoseWidgetAppearance.normalizeTheme(""));
        assertEquals(DoseWidgetAppearance.LIGHT, DoseWidgetAppearance.normalizeTheme("unknown"));
        assertEquals(DoseWidgetAppearance.DARK, DoseWidgetAppearance.normalizeTheme("dark"));
        assertEquals(DoseWidgetAppearance.GLASS_LIGHT, DoseWidgetAppearance.normalizeTheme("glass_light"));
        assertEquals(DoseWidgetAppearance.GLASS_DARK, DoseWidgetAppearance.normalizeTheme("glass_dark"));
        assertTrue(DoseWidgetAppearance.isTranslucent("glass_light"));
        assertTrue(DoseWidgetAppearance.isTranslucent("glass_dark"));
        assertFalse(DoseWidgetAppearance.isTranslucent("light"));
        assertFalse(DoseWidgetAppearance.isTranslucent("dark"));
        assertEquals(DoseWidgetAppearance.LIGHT, DoseWidgetState.theme(null));
    }

    @Test
    public void choosesResponsiveLayoutModeFromWidgetDimensions() {
        assertEquals(DoseWidgetAppearance.LayoutMode.COMPACT, DoseWidgetAppearance.layoutModeForSize(150, 76));
        assertEquals(DoseWidgetAppearance.LayoutMode.WIDE, DoseWidgetAppearance.layoutModeForSize(240, 76));
        assertEquals(DoseWidgetAppearance.LayoutMode.TALL, DoseWidgetAppearance.layoutModeForSize(150, 140));
        assertEquals(DoseWidgetAppearance.LayoutMode.TALL, DoseWidgetAppearance.layoutModeForSize(260, 140));
    }
}
