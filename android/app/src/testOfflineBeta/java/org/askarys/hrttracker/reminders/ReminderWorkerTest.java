package org.askarys.hrttracker.reminders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class ReminderWorkerTest {
    @Test public void androidWakesPassQueuedWebViewWorkAndPreserveOrderWithinEachLane() throws InterruptedException {
        ReminderWorker worker = new ReminderWorker();
        CountDownLatch firstStarted = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        CountDownLatch drained = new CountDownLatch(1);
        List<String> starts = new ArrayList<>();
        try {
            worker.execute(() -> {
                starts.add("running");
                firstStarted.countDown();
                try {
                    releaseFirst.await();
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                }
            });
            assertTrue(firstStarted.await(5, TimeUnit.SECONDS));
            worker.execute(() -> starts.add("bridge 1"));
            worker.executeWake(() -> starts.add("wake 1"));
            worker.execute(() -> starts.add("bridge 2"));
            worker.executeWake(() -> starts.add("wake 2"));
            worker.execute(drained::countDown);
            releaseFirst.countDown();
            assertTrue(drained.await(5, TimeUnit.SECONDS));
            assertEquals(List.of("running", "wake 1", "wake 2", "bridge 1", "bridge 2"), starts);
        } finally {
            worker.shutdown();
        }
    }
}
