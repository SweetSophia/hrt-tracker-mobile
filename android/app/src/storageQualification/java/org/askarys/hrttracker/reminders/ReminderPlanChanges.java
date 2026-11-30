package org.askarys.hrttracker.reminders;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Record-snapshot ordering for the native device's shared local record namespace. */
final class ReminderPlanChanges {
    private record Cancellation(long revision, Set<String> tokens) {}

    private long latestRevision = -1L;
    private final Map<String, Cancellation> pendingDeletes = new HashMap<>();

    boolean isStale(long revision, long savedRevision) {
        return revision < Math.max(latestRevision, savedRevision);
    }

    Map<String, Long> pendingAt(long revision, Map<String, Long> saved) {
        Map<String, Long> pending = new HashMap<>(saved);
        // A fresh process can restore a plan once the WebView rereads the confirmed revision.
        pending.entrySet().removeIf(entry -> entry.getValue() <= revision);
        for (Map.Entry<String, Cancellation> entry : pendingDeletes.entrySet()) {
            long canceledAt = entry.getValue().revision();
            if (canceledAt >= revision) pending.merge(entry.getKey(), canceledAt, Math::max);
        }
        return pending;
    }

    void recordSnapshot(long revision) {
        latestRevision = Math.max(latestRevision, revision);
        pendingDeletes.entrySet().removeIf(entry -> entry.getValue().revision() < revision);
    }

    String recordCancellation(String planKey, long revision) {
        recordSnapshot(revision);
        String token = UUID.randomUUID().toString();
        pendingDeletes.computeIfAbsent(planKey, ignored -> new Cancellation(revision, new HashSet<>()))
            .tokens().add(token);
        return token;
    }

    boolean ownsCancellation(String planKey, String token) {
        Cancellation cancellation = pendingDeletes.get(planKey);
        return cancellation != null && cancellation.tokens().contains(token);
    }

    boolean lastCancellation(String planKey) {
        Cancellation cancellation = pendingDeletes.get(planKey);
        return cancellation != null && cancellation.tokens().size() == 1;
    }

    void releaseCancellation(String planKey, String token) {
        Cancellation cancellation = pendingDeletes.get(planKey);
        if (cancellation != null && cancellation.tokens().remove(token) && cancellation.tokens().isEmpty()) {
            pendingDeletes.remove(planKey);
        }
    }
}
