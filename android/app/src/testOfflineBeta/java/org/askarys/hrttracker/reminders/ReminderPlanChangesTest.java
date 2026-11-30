package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Map;
import org.junit.Test;

public class ReminderPlanChangesTest {
    private final Object owner = new Object();

    @Test public void keepsOnlyTheCancelledPlanMutedAtTheDeletionRevision() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        changes.recordCancellation("selected", 7L, owner);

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
        changes.recordCancellation("selected", 7L, owner);
        changes.recordSnapshot(8L);

        assertEquals(Map.of(), changes.pendingAt(8L, Map.of()));
        assertTrue(changes.isStale(7L, -1L));
        assertFalse(changes.isStale(8L, -1L));
    }

    @Test public void aFailedAttemptCanReleaseOnlyItsOwnCancellation() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        String first = changes.recordCancellation("selected", 7L, owner);
        String other = changes.recordCancellation("other", 7L, owner);
        String current = changes.recordCancellation("selected", 7L, owner);

        assertTrue(changes.ownsCancellation("selected", first, owner));
        assertFalse(changes.ownsCancellation("selected", other, owner));
        assertTrue(changes.ownsCancellation("selected", current, owner));
        assertFalse(changes.lastCancellation("selected"));
        changes.releaseCancellation("selected", current, owner);

        assertTrue(changes.lastCancellation("selected"));
        assertFalse(changes.ownsCancellation("selected", current, owner));
        assertEquals(Map.of("selected", 7L, "other", 7L), changes.pendingAt(7L, Map.of()));
        changes.releaseCancellation("selected", first, owner);
        assertEquals(Map.of("other", 7L), changes.pendingAt(7L, Map.of()));
    }

    @Test public void aReplacementBridgeCanRestoreOnlyPlansWithoutLiveCancellationOwners() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        Object replacement = new Object();
        String oldToken = changes.recordCancellation("selected", 7L, owner);
        String currentToken = changes.recordCancellation("selected", 7L, replacement);
        changes.recordCancellation("other", 7L, owner);
        assertFalse(changes.ownsCancellation("selected", oldToken, replacement));
        changes.releaseCancellation("selected", oldToken, replacement);
        assertTrue(changes.ownsCancellation("selected", oldToken, owner));
        Map<String, Long> saved = Map.of("selected", 7L, "other", 7L);
        assertEquals(saved, changes.pendingAt(7L, saved));

        changes.abandonOwner(owner);

        assertFalse(changes.ownsCancellation("selected", oldToken, owner));
        assertTrue(changes.ownsCancellation("selected", currentToken, replacement));
        assertEquals(Map.of("selected", 7L), changes.pendingAt(7L, saved));
    }

    @Test public void aNewerAcceptedSnapshotRetiresCancellationOwnership() {
        ReminderPlanChanges changes = new ReminderPlanChanges();
        String token = changes.recordCancellation("selected", 7L, owner);

        changes.recordSnapshot(8L);

        assertFalse(changes.ownsCancellation("selected", token, owner));
    }
}
