package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Map;
import org.junit.Test;

public class ReminderPlanChangesTest {
    @Test public void keepsOnlyTheCancelledPlanMutedAtTheDeletionRevision() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        changes.recordCancellation("selected", 7L);

        assertEquals(Map.of("selected", 7L), changes.pendingAt(7L, Map.of()));
        assertEquals(Map.of(), changes.pendingAt(8L, Map.of("selected", 7L)));
    }

    @Test public void aFreshProcessCanApplyTheUnchangedConfirmedSnapshot() {
        ReminderPlanChanges changes = new ReminderPlanChanges();

        assertTrue(changes.isStale(6L, 7L));
        assertFalse(changes.isStale(7L, 7L));
        assertEquals(Map.of(), changes.pendingAt(7L, Map.of("selected", 7L)));
    }

    @Test public void anOlderScheduleStaysStaleAfterThePendingCancellationClears() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        changes.recordCancellation("selected", 7L);
        changes.recordSnapshot(8L);

        assertEquals(Map.of(), changes.pendingAt(8L, Map.of()));
        assertTrue(changes.isStale(7L, -1L));
        assertFalse(changes.isStale(8L, -1L));
    }

    @Test public void aFailedAttemptCanReleaseOnlyItsOwnCancellation() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        String first = changes.recordCancellation("selected", 7L);
        String other = changes.recordCancellation("other", 7L);
        String current = changes.recordCancellation("selected", 7L);

        assertTrue(changes.ownsCancellation("selected", first));
        assertFalse(changes.ownsCancellation("selected", other));
        assertTrue(changes.ownsCancellation("selected", current));
        assertFalse(changes.lastCancellation("selected"));
        changes.releaseCancellation("selected", current);

        assertTrue(changes.lastCancellation("selected"));
        assertFalse(changes.ownsCancellation("selected", current));
        assertEquals(Map.of("selected", 7L, "other", 7L), changes.pendingAt(7L, Map.of()));
        changes.releaseCancellation("selected", first);
        assertEquals(Map.of("other", 7L), changes.pendingAt(7L, Map.of()));
    }

    @Test public void aNewerAcceptedSnapshotRetiresCancellationOwnership() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        String token = changes.recordCancellation("selected", 7L);

        changes.recordSnapshot(8L);

        assertFalse(changes.ownsCancellation("selected", token));
    }
}
