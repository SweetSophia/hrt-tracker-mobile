package org.askarys.hrttracker.reminders;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/** Record-snapshot ordering for the native device's shared local record namespace. */
final class ReminderPlanChanges {
    private record Cancellation(long revision, Map<String, Object> ownersByToken) {}

    private long latestRevision = -1L;
    private final Map<String, Cancellation> pendingDeletes = new HashMap<>();

    boolean isStale(long revision, long savedRevision) {
        return revision < Math.max(latestRevision, savedRevision);
    }

    Map<String, Long> pendingAt(long revision, Map<String, Long> saved) {
        Map<String, Long> pending = new HashMap<>(saved);
        // A replacement WebView can restore a plan once it rereads the confirmed revision.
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

    String recordCancellation(String planKey, long revision, Object owner) {
        recordSnapshot(revision);
        String token = UUID.randomUUID().toString();
        pendingDeletes.computeIfAbsent(planKey, ignored -> new Cancellation(revision, new HashMap<>()))
            .ownersByToken().put(token, owner);
        return token;
    }

    boolean ownsCancellation(String planKey, String token, Object owner) {
        Cancellation cancellation = pendingDeletes.get(planKey);
        return cancellation != null && cancellation.ownersByToken().get(token) == owner;
    }

    boolean lastCancellation(String planKey) {
        Cancellation cancellation = pendingDeletes.get(planKey);
        return cancellation != null && cancellation.ownersByToken().size() == 1;
    }

    void releaseCancellation(String planKey, String token, Object owner) {
        Cancellation cancellation = pendingDeletes.get(planKey);
        if (cancellation != null && cancellation.ownersByToken().remove(token, owner)
            && cancellation.ownersByToken().isEmpty()) {
            pendingDeletes.remove(planKey);
        }
    }

    void abandonOwner(Object owner) {
        for (Cancellation cancellation : pendingDeletes.values()) {
            cancellation.ownersByToken().values().removeIf(candidate -> candidate == owner);
        }
        pendingDeletes.values().removeIf(cancellation -> cancellation.ownersByToken().isEmpty());
    }
}
