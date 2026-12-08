package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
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

        assertThrows(DuressException.class, () -> vault.unlock(DURESS));
        assertEquals(1, wipes.get());
        assertEquals(1, store.deletes);
        assertFalse(vault.isConfigured());
        assertThrows(VaultException.class, () -> vault.unlock(PASSPHRASE));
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
