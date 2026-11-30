package org.askarys.hrttracker.reminders;

import java.util.HashMap;
import java.util.Map;

/** Record-snapshot ordering for the native device's shared local record namespace. */
final class ReminderPlanChanges {
    private long latestRevision = -1L;
    private final Map<String, Long> pendingDeletes = new HashMap<>();

    boolean isStale(long revision, long savedRevision) {
        return revision < Math.max(latestRevision, savedRevision);
    }

    Map<String, Long> pendingAt(long revision, Map<String, Long> saved) {
        Map<String, Long> pending = new HashMap<>(saved);
        // A fresh process can restore a plan once the WebView rereads the confirmed revision.
        pending.entrySet().removeIf(entry -> entry.getValue() <= revision);
        for (Map.Entry<String, Long> entry : pendingDeletes.entrySet()) {
            if (entry.getValue() >= revision) pending.merge(entry.getKey(), entry.getValue(), Math::max);
        }
        return pending;
    }

    void recordSnapshot(long revision) {
        latestRevision = Math.max(latestRevision, revision);
        pendingDeletes.entrySet().removeIf(entry -> entry.getValue() < revision);
    }

    void recordCancellation(String planKey, long revision) {
        recordSnapshot(revision);
        pendingDeletes.put(planKey, revision);
    }
}
