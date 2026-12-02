package org.askarys.hrttracker.widgets;

import static org.junit.Assert.*;

import org.junit.Test;

public class DoseWidgetStateTest {
    @Test
    public void delayedLauncherTapOpensReviewForTheSameOccurrence() {
        assertEquals("upcoming", DoseWidgetState.primary("pending", 70, 80, 200));
        assertEquals("log", DoseWidgetState.primary("pending", 80, 80, 200));
        assertEquals("review", DoseWidgetState.primary("pending", 200, 80, 200));
        assertEquals("log", DoseWidgetState.primary("pending", 201, 200, 0));
        assertEquals("logged", DoseWidgetState.primary("logged", 201, 80, 200));
        assertNull(DoseWidgetState.action("log", "logged", true, null, "saved"));
        assertEquals("review", DoseWidgetState.action("log", "review", false, null, null));
        assertNull(DoseWidgetState.action("undo", "logged", true, "old", "new"));
        assertNull(DoseWidgetState.action("undo", "logged", false, "new", "new"));
        assertEquals("edit", DoseWidgetState.action("edit", "logged", false, "new", "new"));
    }
}
