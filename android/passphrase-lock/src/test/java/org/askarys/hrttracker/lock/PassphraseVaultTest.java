package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.Before;
import org.junit.Test;

public class PassphraseVaultTest {
    private static final char[] PASSPHRASE = "correct horse battery staple".toCharArray();
    private static final char[] NEXT_PASSPHRASE = "a different long passphrase".toCharArray();
    private static final char[] DURESS = "open the vault please".toCharArray();

    private MemoryVaultStore store;
    private PassphraseVault vault;

    @Before
    public void setUp() {
        store = new MemoryVaultStore();
        vault = new PassphraseVault(store, new TestKdf(),
                new FixedRandom(new byte[]{1, 2, 3, 4, 5}), 100_000);
    }

    @Test
    public void createsAndUnlocksVault() throws Exception {
        vault.create(PASSPHRASE, null);
        assertTrue(vault.isConfigured());

        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertFalse(unlocked.isClosed());
            byte[] key = unlocked.copyKey();
            assertEquals(32, key.length);
            Arrays.fill(key, (byte) 0);
        }
        assertThrows(InvalidPassphraseException.class, () -> vault.unlock("wrong".toCharArray()));
    }

    @Test
    public void createWithKeyPreservesDatabaseKey() throws Exception {
        byte[] expected = key(0x5a);
        vault.createWithKey(PASSPHRASE, null, expected);

        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertArrayEquals(expected, unlocked.copyKey());
        }
    }

    @Test
    public void concurrentCreateAcrossInstancesOnlyOneSucceeds() throws Exception {
        PassphraseVault other = new PassphraseVault(store, new TestKdf(),
                new FixedRandom(new byte[]{6, 7, 8, 9, 10}), 100_000);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> first = executor.submit(() -> {
                ready.countDown();
                start.await();
                try {
                    vault.create(PASSPHRASE, null);
                    return true;
                } catch (VaultException expected) {
                    return false;
                }
            });
            Future<Boolean> second = executor.submit(() -> {
                ready.countDown();
                start.await();
                try {
                    other.create(PASSPHRASE, null);
                    return true;
                } catch (VaultException expected) {
                    return false;
                }
            });
            ready.await();
            start.countDown();
            boolean firstCreated = first.get(5, TimeUnit.SECONDS);
            boolean secondCreated = second.get(5, TimeUnit.SECONDS);
            assertTrue(firstCreated ^ secondCreated);
            assertEquals(1, store.writes);
            try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
                assertEquals(32, unlocked.copyKey().length);
            }
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void concurrentChangeAcrossInstancesOnlyOneSucceeds() throws Exception {
        PassphraseVault other = new PassphraseVault(store, new TestKdf(),
                new FixedRandom(new byte[]{6, 7, 8, 9, 10}), 100_000);
        vault.createWithKey(PASSPHRASE, null, key(0x2a));
        store.writes = 0;
        char[] firstNext = NEXT_PASSPHRASE;
        char[] secondNext = "another replacement passphrase".toCharArray();
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> first = executor.submit(() -> {
                ready.countDown();
                start.await();
                try {
                    vault.changePassphrase(PASSPHRASE, firstNext);
                    return true;
                } catch (VaultException expected) {
                    return false;
                }
            });
            Future<Boolean> second = executor.submit(() -> {
                ready.countDown();
                start.await();
                try {
                    other.changePassphrase(PASSPHRASE, secondNext);
                    return true;
                } catch (VaultException expected) {
                    return false;
                }
            });
            ready.await();
            start.countDown();
            boolean firstChanged = first.get(5, TimeUnit.SECONDS);
            boolean secondChanged = second.get(5, TimeUnit.SECONDS);
            assertTrue(firstChanged ^ secondChanged);
            assertEquals(1, store.writes);
            char[] winner = firstChanged ? firstNext : secondNext;
            char[] loser = firstChanged ? secondNext : firstNext;
            try (UnlockedKey unlocked = vault.unlock(winner)) {
                assertEquals(32, unlocked.copyKey().length);
            }
            assertThrows(InvalidPassphraseException.class, () -> vault.unlock(loser));
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void duressWipesVaultAndCallsTargetOnce() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);
        long generationBefore = PassphraseVault.wipeGeneration();

        assertThrows(DuressException.class, () -> vault.unlock(DURESS));
        assertEquals(1, wipes.get());
        assertEquals(1, store.deletes);
        assertTrue(PassphraseVault.wipeGeneration() > generationBefore);
        assertFalse(vault.isConfigured());
        assertThrows(VaultException.class, () -> vault.unlock(PASSPHRASE));
    }

    @Test
    public void disableAdvancesWipeGeneration() throws Exception {
        vault.create(PASSPHRASE, null);
        long generationBefore = PassphraseVault.wipeGeneration();

        vault.disable(PASSPHRASE, key -> {});

        assertTrue(PassphraseVault.wipeGeneration() > generationBefore);
        assertFalse(vault.isConfigured());
    }

    @Test
    public void disableAdvancesWipeGenerationBeforeConsumer() throws Exception {
        vault.create(PASSPHRASE, null);
        long generationBefore = PassphraseVault.wipeGeneration();
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> disable = executor.submit(() -> {
                vault.disable(PASSPHRASE, key -> {
                    entered.countDown();
                    try {
                        if (!release.await(5, TimeUnit.SECONDS)) {
                            throw new IOException("timed out waiting for consumer release");
                        }
                    } catch (InterruptedException error) {
                        Thread.currentThread().interrupt();
                        throw new IOException(error);
                    }
                });
                return null;
            });
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            assertTrue(PassphraseVault.wipeGeneration() > generationBefore);
            release.countDown();
            disable.get(5, TimeUnit.SECONDS);
            assertFalse(vault.isConfigured());
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    public void disableFailsWhenConsumerRemovesVault() throws Exception {
        vault.createWithKey(PASSPHRASE, null, key(0x61));

        assertThrows(VaultException.class, () -> vault.disable(PASSPHRASE, key -> vault.destroy()));
        assertFalse(vault.isConfigured());
    }

    @Test
    public void unlockDoesNotReturnKeyAfterConcurrentDestroy() throws Exception {
        BlockingReadVaultStore blocking = new BlockingReadVaultStore();
        PassphraseVault first = new PassphraseVault(blocking, new TestKdf(),
                new FixedRandom(new byte[]{1, 2, 3, 4, 5}), 100_000);
        PassphraseVault second = new PassphraseVault(blocking, new TestKdf(),
                new FixedRandom(new byte[]{6, 7, 8, 9, 10}), 100_000);
        first.createWithKey(PASSPHRASE, null, key(0x62));
        blocking.blockReads = true;

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<UnlockedKey> pending = executor.submit(() -> first.unlock(PASSPHRASE));
            assertTrue(blocking.readStarted.await(5, TimeUnit.SECONDS));
            second.destroy();
            blocking.releaseRead.countDown();

            ExecutionException error =
                    assertThrows(ExecutionException.class, () -> pending.get(5, TimeUnit.SECONDS));
            assertTrue(error.getCause() instanceof VaultException);
            assertFalse(first.isConfigured());
        } finally {
            blocking.releaseRead.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    public void destroyAdvancesWipeGeneration() throws Exception {
        vault.create(PASSPHRASE, null);
        long generationBefore = PassphraseVault.wipeGeneration();

        vault.destroy();

        assertTrue(PassphraseVault.wipeGeneration() > generationBefore);
        assertFalse(vault.isConfigured());
    }

    @Test
    public void duressDeleteWaitsForInFlightChangeWrite() throws Exception {
        BlockingVaultStore blocking = new BlockingVaultStore();
        PassphraseVault first = new PassphraseVault(blocking, new TestKdf(),
                new FixedRandom(new byte[]{1, 2, 3, 4, 5}), 100_000);
        PassphraseVault second = new PassphraseVault(blocking, new TestKdf(),
                new FixedRandom(new byte[]{6, 7, 8, 9, 10}), 100_000);
        first.setWipeTarget(() -> {});
        first.createWithKey(PASSPHRASE, DURESS, key(0x44));
        second.setWipeTarget(() -> {});
        blocking.blockWrites = true;

        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> change = executor.submit(() -> {
                first.changePassphrase(PASSPHRASE, NEXT_PASSPHRASE, DURESS);
                return null;
            });
            assertTrue(blocking.writeStarted.await(5, TimeUnit.SECONDS));
            int readsBeforeDuress = blocking.reads.get();
            Future<Boolean> duress = executor.submit(() -> {
                try {
                    second.unlock(DURESS);
                    return false;
                } catch (DuressException expected) {
                    return true;
                }
            });
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (blocking.reads.get() <= readsBeforeDuress && System.nanoTime() < deadline) {
                Thread.yield();
            }
            assertTrue(blocking.reads.get() > readsBeforeDuress);
            // The change holds the mutation lock inside write(); deletion must not overtake it.
            assertFalse(blocking.deleteEntered.await(200, TimeUnit.MILLISECONDS));

            blocking.releaseWrite.countDown();
            change.get(5, TimeUnit.SECONDS);
            assertTrue(duress.get(5, TimeUnit.SECONDS));
            assertEquals(1, blocking.delegate.deletes);
            assertFalse(first.isConfigured());
            assertFalse(second.isConfigured());
        } finally {
            blocking.releaseWrite.countDown();
            executor.shutdownNow();
        }
    }

    private static final class BlockingReadVaultStore implements VaultStore {
        private final MemoryVaultStore delegate = new MemoryVaultStore();
        private final CountDownLatch readStarted = new CountDownLatch(1);
        private final CountDownLatch releaseRead = new CountDownLatch(1);
        private volatile boolean blockReads;

        @Override
        public byte[] read() throws IOException {
            byte[] value = delegate.read();
            if (blockReads) {
                blockReads = false;
                readStarted.countDown();
                try {
                    if (!releaseRead.await(5, TimeUnit.SECONDS)) {
                        throw new IOException("timed out waiting for read release");
                    }
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new IOException(error);
                }
            }
            return value;
        }

        @Override
        public void write(byte[] value) throws IOException {
            delegate.write(value);
        }

        @Override
        public void delete() throws IOException {
            delegate.delete();
        }

        @Override
        public boolean exists() {
            return delegate.exists();
        }
    }

    private static final class BlockingVaultStore implements VaultStore {
        private final MemoryVaultStore delegate = new MemoryVaultStore();
        private final CountDownLatch writeStarted = new CountDownLatch(1);
        private final CountDownLatch releaseWrite = new CountDownLatch(1);
        private final CountDownLatch deleteEntered = new CountDownLatch(1);
        private final AtomicInteger reads = new AtomicInteger();
        private volatile boolean blockWrites;

        @Override
        public byte[] read() {
            reads.incrementAndGet();
            return delegate.read();
        }

        @Override
        public void write(byte[] value) throws IOException {
            if (blockWrites) {
                writeStarted.countDown();
                try {
                    if (!releaseWrite.await(5, TimeUnit.SECONDS)) {
                        throw new IOException("timed out waiting for write release");
                    }
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new IOException(error);
                }
            }
            delegate.write(value);
        }

        @Override
        public void delete() throws IOException {
            deleteEntered.countDown();
            delegate.delete();
        }

        @Override
        public boolean exists() {
            return delegate.exists();
        }
    }

    @Test
    public void duressTargetLinkageErrorIsReportedAsDuressException() throws Exception {
        vault.setWipeTarget(() -> {
            throw new LinkageError("synthetic target failure");
        });
        vault.create(PASSPHRASE, DURESS);

        DuressException error = assertThrows(DuressException.class, () -> vault.unlock(DURESS));
        assertTrue(error.getSuppressed().length > 0);
        assertFalse(vault.isConfigured());
    }

    @Test
    public void wrongPassphraseDoesNotWipe() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        assertThrows(InvalidPassphraseException.class, () -> vault.unlock("wrong".toCharArray()));
        assertEquals(0, wipes.get());
        assertTrue(vault.isConfigured());
        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
    }

    @Test
    public void duressRequiresWipeTarget() {
        assertThrows(VaultException.class, () -> vault.create(PASSPHRASE, DURESS));
        assertFalse(vault.isConfigured());
    }

    @Test
    public void duressVaultRefusesUnlockWithoutWipeTarget() throws Exception {
        vault.setWipeTarget(() -> {});
        vault.create(PASSPHRASE, DURESS);
        vault.setWipeTarget(null);

        assertThrows(VaultException.class, () -> vault.unlock(PASSPHRASE));
        assertTrue(vault.isConfigured());
    }

    @Test
    public void rejectsEqualNormalAndDuressPassphrases() {
        vault.setWipeTarget(() -> {});
        assertThrows(VaultException.class, () -> vault.create(PASSPHRASE, PASSPHRASE.clone()));
        assertFalse(vault.isConfigured());
    }

    @Test
    public void rejectsExistingVault() throws Exception {
        vault.create(PASSPHRASE, null);
        assertThrows(VaultException.class, () -> vault.create(PASSPHRASE, null));
        assertTrue(vault.isConfigured());
    }

    @Test
    public void changePassphraseKeepsKeyAndInvalidatesOld() throws Exception {
        byte[] expected = key(0x6b);
        vault.createWithKey(PASSPHRASE, null, expected);

        vault.changePassphrase(PASSPHRASE, NEXT_PASSPHRASE);
        assertThrows(InvalidPassphraseException.class, () -> vault.unlock(PASSPHRASE));
        try (UnlockedKey unlocked = vault.unlock(NEXT_PASSPHRASE)) {
            assertArrayEquals(expected, unlocked.copyKey());
        }
    }

    @Test
    public void changePassphraseRejectsWhenDuressConfigured() throws Exception {
        vault.setWipeTarget(() -> {});
        vault.create(PASSPHRASE, DURESS);

        assertThrows(VaultException.class, () -> vault.changePassphrase(PASSPHRASE, NEXT_PASSPHRASE));
        assertTrue(vault.isConfigured());
        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
    }

    @Test
    public void changePassphraseWithDuressPreservesBoth() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        vault.changePassphrase(PASSPHRASE, NEXT_PASSPHRASE, DURESS);
        assertThrows(InvalidPassphraseException.class, () -> vault.unlock(PASSPHRASE));
        try (UnlockedKey unlocked = vault.unlock(NEXT_PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
        assertThrows(DuressException.class, () -> vault.unlock(DURESS));
        assertEquals(1, wipes.get());
        assertFalse(vault.isConfigured());
    }

    @Test
    public void changePassphraseWithDuressCurrentWipes() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        assertThrows(DuressException.class, () -> vault.changePassphrase(DURESS, NEXT_PASSPHRASE));
        assertEquals(1, wipes.get());
        assertFalse(vault.isConfigured());
    }

    @Test
    public void changePassphraseWithDuressCurrentAndEmptyNextStillWipes() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        assertThrows(DuressException.class, () -> vault.changePassphrase(DURESS, new char[0]));
        assertEquals(1, wipes.get());
        assertFalse(vault.isConfigured());
    }

    @Test
    public void verifyKeyWithDuressWipes() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        assertThrows(DuressException.class, () -> vault.verifyKey(DURESS, key(1)));
        assertEquals(1, wipes.get());
        assertFalse(vault.isConfigured());
    }

    @Test
    public void verifyKeyWithDuressAndInvalidKeyStillWipes() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        assertThrows(DuressException.class, () -> vault.verifyKey(DURESS, new byte[1]));
        assertEquals(1, wipes.get());
        assertFalse(vault.isConfigured());
    }

    @Test
    public void disableWithDuressAndNullConsumerStillWipes() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, DURESS);

        assertThrows(DuressException.class, () -> vault.disable(DURESS, null));
        assertEquals(1, wipes.get());
        assertFalse(vault.isConfigured());
    }

    @Test
    public void disableHandsKeyToConsumerAndDeletesVault() throws Exception {
        byte[] expected = key(0x7c);
        vault.createWithKey(PASSPHRASE, null, expected);
        AtomicReference<byte[]> captured = new AtomicReference<>();

        vault.disable(PASSPHRASE, key -> captured.set(key.clone()));

        assertArrayEquals(expected, captured.get());
        assertFalse(vault.isConfigured());
        assertEquals(1, store.deletes);
        assertThrows(VaultException.class, () -> vault.unlock(PASSPHRASE));
    }

    @Test
    public void disableKeepsVaultWhenConsumerFails() throws Exception {
        vault.create(PASSPHRASE, null);

        assertThrows(VaultException.class, () -> vault.disable(PASSPHRASE, key -> {
            throw new Exception("consumer failed");
        }));

        assertTrue(vault.isConfigured());
        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
    }

    @Test
    public void destroyDeletesVaultWithoutWipe() throws Exception {
        AtomicInteger wipes = new AtomicInteger();
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create(PASSPHRASE, null);

        vault.destroy();

        assertFalse(vault.isConfigured());
        assertEquals(0, wipes.get());
        assertEquals(1, store.deletes);
    }

    @Test
    public void unlockedKeyZeroizesAndRejectsCopyAfterClose() {
        byte[] raw = key(0x33);
        UnlockedKey unlocked = new UnlockedKey(raw);
        assertArrayEquals(raw, unlocked.copyKey());
        unlocked.close();
        assertTrue(unlocked.isClosed());
        assertThrows(IllegalStateException.class, unlocked::copyKey);
        assertArrayEquals(new byte[32], raw);
        unlocked.close();
    }

    @Test
    public void rejectsEmptyPassphraseAndInvalidKeyLength() {
        assertThrows(VaultException.class, () -> vault.create(new char[0], null));
        assertThrows(VaultException.class,
                () -> vault.createWithKey(PASSPHRASE, null, new byte[31]));
        assertFalse(vault.isConfigured());
    }

    @Test
    public void unlockWhenNotConfiguredFails() {
        assertThrows(VaultException.class, () -> vault.unlock(PASSPHRASE));
    }

    @Test
    public void isConfiguredReflectsStore() throws Exception {
        assertFalse(vault.isConfigured());
        vault.create(PASSPHRASE, null);
        assertTrue(vault.isConfigured());
        vault.destroy();
        assertFalse(vault.isConfigured());
    }

    @Test
    public void closeRejectsFurtherOperations() throws Exception {
        vault.create(PASSPHRASE, null);
        vault.close();
        assertThrows(IllegalStateException.class, () -> vault.unlock(PASSPHRASE));
        assertThrows(IllegalStateException.class, () -> vault.create(PASSPHRASE, null));
    }

    @Test
    public void changePassphraseKeepsOldEnvelopeOnWriteFailure() throws Exception {
        vault.create(PASSPHRASE, null);
        store.failWrite = true;
        assertThrows(VaultException.class, () -> vault.changePassphrase(PASSPHRASE, NEXT_PASSPHRASE));
        store.failWrite = false;

        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
        assertThrows(InvalidPassphraseException.class, () -> vault.unlock(NEXT_PASSPHRASE));
    }

    @Test
    public void changePassphraseWithNullDuressDoesNotRemoveDuress() throws Exception {
        vault.setWipeTarget(() -> {});
        vault.create(PASSPHRASE, DURESS);

        assertThrows(VaultException.class, () -> vault.changePassphrase(PASSPHRASE, NEXT_PASSPHRASE, null));
        assertTrue(vault.isConfigured());
        assertTrue(VaultEnvelope.hasDuress(store.read()));
        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
    }

    @Test
    public void disableKeepsVaultWhenDeleteFails() throws Exception {
        vault.create(PASSPHRASE, null);
        store.failDelete = true;

        assertThrows(VaultException.class, () -> vault.disable(PASSPHRASE, key -> {}));
        assertTrue(vault.isConfigured());
        try (UnlockedKey unlocked = vault.unlock(PASSPHRASE)) {
            assertEquals(32, unlocked.copyKey().length);
        }
    }

    @Test
    public void createWithKeyFailsCleanlyWhenWriteFails() throws Exception {
        store.failWrite = true;
        assertThrows(VaultException.class, () -> vault.createWithKey(PASSPHRASE, null, key(1)));
        assertFalse(vault.isConfigured());

        store.failWrite = false;
        vault.createWithKey(PASSPHRASE, null, key(1));
        assertTrue(vault.isConfigured());
    }

    @Test
    public void destroyFailsWhenDeleteFails() throws Exception {
        vault.create(PASSPHRASE, null);
        store.failDelete = true;

        assertThrows(VaultException.class, vault::destroy);
        assertTrue(vault.isConfigured());
    }

    @Test
    public void verifyKeyComparesTheUnwrappedKey() throws Exception {
        vault.createWithKey(PASSPHRASE, null, key(0x42));

        assertTrue(vault.verifyKey(PASSPHRASE, key(0x42)));
        assertFalse(vault.verifyKey(PASSPHRASE, key(0x43)));
    }

    @Test
    public void normalizesUnicodePassphrasesToNfc() throws Exception {
        MemoryVaultStore shared = new MemoryVaultStore();
        PassphraseVault normalized = new PassphraseVault(shared, new TestKdf(),
                new FixedRandom(new byte[]{9, 8, 7, 6, 5}), 100_000, new JavaNfcNormalizer());
        normalized.createWithKey(new char[]{'e', '\u0301'}, null, key(0x63));

        try (UnlockedKey unlocked = normalized.unlock(new char[]{'\u00e9'})) {
            byte[] copy = unlocked.copyKey();
            try {
                assertArrayEquals(key(0x63), copy);
            } finally {
                Arrays.fill(copy, (byte) 0);
            }
        }
    }

    private static byte[] key(int value) {
        byte[] key = new byte[32];
        Arrays.fill(key, (byte) value);
        return key;
    }

    private static final class TestKdf implements Kdf {
        @Override
        public byte[] derive(char[] passphrase, byte[] salt, int iterations, int length)
                throws GeneralSecurityException {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(salt);
            digest.update(Integer.toString(iterations).getBytes(StandardCharsets.US_ASCII));
            digest.update(new String(passphrase).getBytes(StandardCharsets.UTF_8));
            return Arrays.copyOf(digest.digest(), length);
        }
    }
}
