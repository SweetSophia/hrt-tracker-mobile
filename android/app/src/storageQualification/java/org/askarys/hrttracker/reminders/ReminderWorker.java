package org.askarys.hrttracker.reminders;

import java.util.concurrent.PriorityBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Serializes ledger writes and lets time-limited broadcasts pass queued WebView calls. */
final class ReminderWorker {
    private record Work(int priority, long sequence, Runnable task) implements Runnable, Comparable<Work> {
        @Override public void run() {
            task.run();
        }

        @Override public int compareTo(Work other) {
            int lane = Integer.compare(priority, other.priority());
            return lane == 0 ? Long.compare(sequence, other.sequence()) : lane;
        }
    }

    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
        new PriorityBlockingQueue<>(), task -> new Thread(task, "Dose reminders"));
    private long sequence;

    void execute(Runnable task) {
        submit(1, task);
    }

    void executeWake(Runnable task) {
        submit(0, task);
    }

    private synchronized void submit(int priority, Runnable task) {
        executor.execute(new Work(priority, sequence++, task));
    }

    void shutdown() {
        executor.shutdownNow();
    }
}
