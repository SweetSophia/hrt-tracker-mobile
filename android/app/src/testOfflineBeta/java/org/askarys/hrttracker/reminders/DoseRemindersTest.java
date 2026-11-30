package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.ArrayList;
import java.util.List;
import org.askarys.hrttracker.reminders.DoseReminders.Delivery;
import org.askarys.hrttracker.reminders.DoseReminders.DeliveryState;
import org.askarys.hrttracker.reminders.DoseReminders.Target;
import org.json.JSONException;
import org.junit.Test;

public class DoseRemindersTest {

    private static final long CORRECTED_TIME = 9 * 3_600_000L;
    private static final Target SLOT = new Target("a".repeat(64), 20_000, 540);
    private static final Delivery ORIGINAL = new Delivery(SLOT, "old", DeliveryState.POSTED);

    @Test public void rearmKeepsOldTagForCancellationAndRejectsItsTap() {
        Delivery rearming = ORIGINAL.rearm();

        assertEquals("reminder/old", rearming.tag());
        assertFalse(rearming.matchesOpen("old"));
        assertFalse(rearming.pending());
        assertFalse(rearming.posted());
    }

    @Test public void afterRetractionTheSlotWaitsUntilItsCorrectedTime() {
        Delivery waiting = ORIGINAL.rearm().afterRetraction(CORRECTED_TIME, CORRECTED_TIME - 1, true);

        assertEquals(SLOT, waiting.target());
        assertTrue(waiting.token().isEmpty());
        assertFalse(waiting.pending());

        Delivery due = waiting.afterRetraction(CORRECTED_TIME, CORRECTED_TIME, true);
        assertEquals(SLOT, due.target());
        assertTrue(due.pending());
        assertFalse(due.matchesOpen("old"));
    }

    @Test public void retractionAfterCorrectedTimeMakesAFreshPendingClaim() {
        Delivery due = ORIGINAL.rearm().afterRetraction(CORRECTED_TIME, CORRECTED_TIME + 1, true);

        assertEquals(SLOT, due.target());
        assertTrue(due.pending());
        assertFalse(due.posted());
        assertFalse(due.token().isEmpty());
        assertNotEquals("reminder/old", due.tag());
    }

    @Test public void retractionDropsMissingAndExpiredSlots() {
        Delivery rearming = ORIGINAL.rearm();

        assertNull(rearming.afterRetraction(CORRECTED_TIME, CORRECTED_TIME + 1, false));
        assertNull(rearming.afterRetraction(CORRECTED_TIME, CORRECTED_TIME + 4 * 3_600_000L + 1, true));
    }

    @Test public void keepsAnEligibleRuleAfter4096CanceledRows() throws JSONException {
        List<Integer> appended = new ArrayList<>();
        boolean incomplete = DoseReminders.appendRules(4_097, index -> index < 4_096, 128, (index, remaining) -> {
            appended.add(index);
            return 128;
        });

        assertEquals(List.of(4_096), appended);
        assertFalse(incomplete);
    }

    @Test public void reportsACompleteScheduleWhenAllRowsAreCanceled() throws JSONException {
        assertFalse(DoseReminders.appendRules(4_097, index -> true, 128, (index, remaining) -> {
            fail("Canceled rules must not be serialized");
            return 0;
        }));
    }

    @Test public void capsEligibleWorkEvenWhenTheRulesDoNotFit() throws JSONException {
        List<Integer> considered = new ArrayList<>();
        boolean incomplete = DoseReminders.appendRules(4_098, index -> index == 0, 128, (index, remaining) -> {
            considered.add(index);
            return 0;
        });

        assertEquals(4_096, considered.size());
        assertEquals(Integer.valueOf(1), considered.getFirst());
        assertEquals(Integer.valueOf(4_096), considered.getLast());
        assertTrue(incomplete);
    }

    @Test public void reportsCountOverflowOnlyForAnExtraEligibleRule() throws JSONException {
        DoseReminders.RuleAppender append = (index, remaining) -> 1;
        assertFalse(DoseReminders.appendRules(4_097, index -> index == 4_096, 4_097, append));
        assertTrue(DoseReminders.appendRules(4_097, index -> false, 4_097, append));
    }

    @Test public void aRuleThatExceedsTheSnapshotBudgetLeavesRoomForASmallerRule() throws JSONException {
        int[] sizes = {4, 7, 6, 1};
        List<Integer> appended = new ArrayList<>();
        boolean incomplete = DoseReminders.appendRules(sizes.length, index -> false, 10, (index, remaining) -> {
            if (sizes[index] > remaining) return 0;
            appended.add(index);
            return sizes[index];
        });

        assertEquals(List.of(0, 2), appended);
        assertTrue(incomplete);
    }
}
