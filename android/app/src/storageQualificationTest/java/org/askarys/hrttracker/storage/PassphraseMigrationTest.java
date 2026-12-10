package org.askarys.hrttracker.storage;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.askarys.hrttracker.lock.DuressException;
import org.askarys.hrttracker.lock.PassphraseVault;
import org.askarys.hrttracker.lock.UnlockedKey;
import org.askarys.hrttracker.storage.RecordProtocol.Change;
import org.junit.*;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class PassphraseMigrationTest {
    private static final String LOCAL = "records:v1:[\"offline\",\"local\"]";

    private Context context;
    private String id;
    private String vaultId;
    private File root;
    private EncryptedRecordStore store;
    private PassphraseVault vault;

    @Before public void setup() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        id = "test-" + UUID.randomUUID();
        vaultId = "test-" + UUID.randomUUID();
        root = new File(context.getNoBackupFilesDir(), "native-records/" + id);
        vault = new PassphraseVault(context, vaultId);
        vault.setWipeTarget(() -> delete(root));
    }

    @After public void cleanup() throws Exception {
        if (store != null) store.close();
        vault.destroy();
        delete(root);
    }

    private static char[] passphrase() { return "synthetic-passphrase".toCharArray(); }
    private static char[] duress() { return "synthetic-duress".toCharArray(); }

    private static void delete(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        file.delete();
    }

    private void writeLegacy(String value) throws Exception {
        store = new EncryptedRecordStore(context, id, "offline");
        store.initialize();
        store.commit(Collections.singletonList(new Change(LOCAL, 0,
            Collections.singletonMap("hrt-events", value), Collections.emptyList())));
        store.close();
    }

    private void migrate() throws Exception {
        EncryptedRecordStore.migrateLegacyKey(context, id, "offline",
            key -> vault.createWithKey(passphrase(), duress(), key));
    }

    private byte[] unlockKey() throws Exception {
        try (UnlockedKey unlocked = vault.unlock(passphrase())) {
            return unlocked.copyKey();
        }
    }

    private EncryptedRecordStore providerStore() throws Exception {
        EncryptedRecordStore candidate = new EncryptedRecordStore(context, id, "offline", this::unlockKey);
        candidate.initialize();
        return candidate;
    }

    @Test public void hasLegacyKeyReflectsTheKeyFile() throws Exception {
        assertFalse(EncryptedRecordStore.hasLegacyKey(context, id));
        writeLegacy("synthetic-has-legacy");
        assertTrue(EncryptedRecordStore.hasLegacyKey(context, id));
        migrate();
        assertFalse(EncryptedRecordStore.hasLegacyKey(context, id));
    }

    @Test public void upgradeMovesLegacyKeyAndPreservesRecords() throws Exception {
        writeLegacy("synthetic-upgrade");
        migrate();
        assertFalse(new File(root, "key.sealed").exists());
        store = providerStore();
        assertEquals("synthetic-upgrade", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void stalePendingLegacyKeyDoesNotBlockProvider() throws Exception {
        writeLegacy("synthetic-pending");
        migrate();
        File pending = new File(root, ".pending-stale.sealed");
        try (FileOutputStream output = new FileOutputStream(pending)) {
            output.write(new byte[] {1, 2, 3});
        }
        store = providerStore();
        assertFalse(pending.exists());
        assertEquals("synthetic-pending", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void repeatedInitializeDoesNotReinvokeProvider() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        store = new EncryptedRecordStore(context, id, "offline", () -> {
            if (calls.incrementAndGet() != 1) throw new IOException("provider called twice");
            byte[] key = new byte[32];
            Arrays.fill(key, (byte) 7);
            return key;
        });
        store.initialize();
        store.initialize();
        assertEquals(1, calls.get());
    }

    @Test public void closeThenInitializeInvokesProviderAgain() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        store = new EncryptedRecordStore(context, id, "offline", () -> {
            calls.incrementAndGet();
            byte[] key = new byte[32];
            Arrays.fill(key, (byte) 7);
            return key;
        });
        store.initialize();
        store.close();
        store.initialize();
        assertEquals(2, calls.get());
    }

    @Test public void closeDuringProviderPreventsOpen() throws Exception {
        byte[] seed = new byte[32];
        Arrays.fill(seed, (byte) 7);
        store = new EncryptedRecordStore(context, id, "offline", () -> seed.clone());
        store.initialize();
        store.commit(Collections.singletonList(new Change(LOCAL, 0,
                Collections.singletonMap("hrt-events", "synthetic-close"), Collections.emptyList())));
        store.close();

        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        EncryptedRecordStore candidate = new EncryptedRecordStore(context, id, "offline", () -> {
            entered.countDown();
            try {
                if (!release.await(20, TimeUnit.SECONDS)) {
                    throw new IOException("timed out waiting for close");
                }
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new IOException("interrupted", error);
            }
            return seed.clone();
        });
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> initialization = executor.submit(() -> {
                candidate.initialize();
                return null;
            });
            assertTrue(entered.await(10, TimeUnit.SECONDS));
            candidate.close();
            release.countDown();

            ExecutionException failure = assertThrows(ExecutionException.class,
                    () -> initialization.get(20, TimeUnit.SECONDS));
            assertTrue(failure.getCause() instanceof IOException);
            assertTrue(failure.getCause().getMessage().contains("Store closed during initialization"));
            assertThrows(IllegalStateException.class, () -> candidate.read(LOCAL));
        } finally {
            release.countDown();
            executor.shutdownNow();
            candidate.close();
            Arrays.fill(seed, (byte) 0);
        }
    }

    @Test public void concurrentInitializeWaitsForValidation() throws Exception {
        CountDownLatch opened = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger calls = new AtomicInteger();
        store = new EncryptedRecordStore(context, id, "offline", () -> {
            calls.incrementAndGet();
            byte[] key = new byte[32];
            Arrays.fill(key, (byte) 7);
            return key;
        }, () -> {
            opened.countDown();
            try {
                if (!release.await(20, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(error);
            }
        });
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> first = executor.submit(() -> {
                store.initialize();
                return null;
            });
            assertTrue(opened.await(10, TimeUnit.SECONDS));
            CountDownLatch secondStarted = new CountDownLatch(1);
            Future<?> second = executor.submit(() -> {
                secondStarted.countDown();
                store.initialize();
                return null;
            });
            assertTrue(secondStarted.await(10, TimeUnit.SECONDS));
            assertThrows(TimeoutException.class, () -> second.get(200, TimeUnit.MILLISECONDS));
            release.countDown();
            first.get(20, TimeUnit.SECONDS);
            second.get(20, TimeUnit.SECONDS);
            assertEquals(1, calls.get());
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    @Test public void migrationFailureKeepsLegacyKey() throws Exception {
        writeLegacy("synthetic-failure");
        assertThrows(IOException.class, () -> EncryptedRecordStore.migrateLegacyKey(context, id, "offline",
            key -> { throw new IOException("synthetic migration failure"); }));
        assertTrue(new File(root, "key.sealed").isFile());
        store = new EncryptedRecordStore(context, id, "offline");
        store.initialize();
        assertEquals("synthetic-failure", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void crashWindowRetryDeletesLegacyKey() throws Exception {
        writeLegacy("synthetic-crash");
        assertThrows(IOException.class, () -> EncryptedRecordStore.migrateLegacyKey(context, id, "offline", key -> {
            vault.createWithKey(passphrase(), duress(), key);
            throw new IOException("synthetic crash after vault write");
        }));
        assertTrue(vault.isConfigured());
        assertTrue(new File(root, "key.sealed").isFile());

        EncryptedRecordStore.migrateLegacyKey(context, id, "offline", key -> {
            try (UnlockedKey existing = vault.unlock(passphrase())) {
                byte[] copy = existing.copyKey();
                try { assertArrayEquals(copy, key); } finally { Arrays.fill(copy, (byte) 0); }
            }
        });
        assertFalse(new File(root, "key.sealed").exists());
        store = providerStore();
        assertEquals("synthetic-crash", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void providerKeyIsZeroedAfterInitialization() throws Exception {
        byte[] key = new byte[32];
        Arrays.fill(key, (byte) 0x5a);
        EncryptedRecordStore candidate =
                new EncryptedRecordStore(context, id, "offline", () -> key);
        try {
            candidate.initialize();
            assertArrayEquals(new byte[32], key);
        } finally {
            candidate.close();
        }
    }

    @Test public void dualArtifactStateCanBeRecovered() throws Exception {
        writeLegacy("synthetic-dual");
        migrate();
        byte[] key = unlockKey();
        try {
            EncryptedRecordStore.restoreLegacyKey(context, id, "offline", key);
        } finally {
            Arrays.fill(key, (byte) 0);
        }
        assertTrue(new File(root, "key.sealed").isFile());

        EncryptedRecordStore.migrateLegacyKey(context, id, "offline", candidate -> {
            if (!vault.verifyKey(passphrase(), candidate)) {
                throw new IOException("synthetic vault mismatch");
            }
        });
        assertFalse(new File(root, "key.sealed").exists());
        store = providerStore();
        assertEquals("synthetic-dual", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void providerRefusesLegacyKeyBeforeMigration() throws Exception {
        writeLegacy("synthetic-legacy");
        migrate();
        byte[] key = unlockKey();
        try {
            EncryptedRecordStore.restoreLegacyKey(context, id, "offline", key);
        } finally {
            Arrays.fill(key, (byte) 0);
        }

        IOException refused = assertThrows(IOException.class, this::providerStore);
        assertTrue(refused.getMessage().contains("Legacy key still present"));
        assertTrue(new File(root, "key.sealed").isFile());

        store = new EncryptedRecordStore(context, id, "offline");
        store.initialize();
        assertEquals("synthetic-legacy", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void providerIsNotCalledWhenLegacyKeyIsPresent() throws Exception {
        writeLegacy("synthetic-no-unlock");
        migrate();
        byte[] key = unlockKey();
        try {
            EncryptedRecordStore.restoreLegacyKey(context, id, "offline", key);
        } finally {
            Arrays.fill(key, (byte) 0);
        }

        AtomicInteger calls = new AtomicInteger();
        store = new EncryptedRecordStore(context, id, "offline", () -> {
            calls.incrementAndGet();
            return new byte[32];
        });
        assertThrows(IOException.class, store::initialize);
        assertEquals(0, calls.get());
    }

    @Test public void providerWipeDuringKeyResolutionPreventsOpen() throws Exception {
        AtomicBoolean configured = new AtomicBoolean(true);
        AtomicReference<byte[]> handed = new AtomicReference<>();
        store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
            @Override public byte[] key() {
                configured.set(false);
                byte[] key = new byte[32];
                Arrays.fill(key, (byte) 7);
                handed.set(key);
                return key;
            }

            @Override public boolean isStillConfigured() {
                return configured.get();
            }
        });
        IOException refused = assertThrows(IOException.class, store::initialize);
        assertTrue(refused.getMessage().contains("Record storage changed"));
        assertArrayEquals(new byte[32], handed.get());
        assertFalse(new File(root, "records.db").exists());
        assertFalse(new File(root, "initialized").exists());
    }

    @Test public void providerWipeBeforeStoreLockPreventsFirstOpen() throws Exception {
        AtomicInteger generationCalls = new AtomicInteger();
        AtomicReference<byte[]> handed = new AtomicReference<>();
        store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
            @Override public byte[] key() {
                byte[] key = new byte[32];
                Arrays.fill(key, (byte) 7);
                handed.set(key);
                return key;
            }

            @Override public long generation() {
                return generationCalls.incrementAndGet() >= 3 ? 1L : 0L;
            }
        });
        IOException refused = assertThrows(IOException.class, store::initialize);
        assertTrue(refused.getMessage().contains("Record storage changed"));
        assertArrayEquals(new byte[32], handed.get());
        assertFalse(new File(root, "records.db").exists());
        assertFalse(new File(root, "initialized").exists());
    }

    @Test public void providerWipeDuringOpenPreventsFirstOpen() throws Exception {
        AtomicLong generation = new AtomicLong();
        AtomicReference<byte[]> handed = new AtomicReference<>();
        store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
            @Override public byte[] key() {
                byte[] key = new byte[32];
                Arrays.fill(key, (byte) 7);
                handed.set(key);
                return key;
            }

            @Override public long generation() {
                return generation.get();
            }
        }, generation::incrementAndGet);
        IOException refused = assertThrows(IOException.class, store::initialize);
        assertTrue(refused.getMessage().contains("Record storage changed"));
        assertArrayEquals(new byte[32], handed.get());
        assertFalse(new File(root, "records.db").exists());
        assertFalse(new File(root, "initialized").exists());
    }

    @Test public void providerWipeAfterMarkerPreventsFirstOpen() throws Exception {
        AtomicInteger generationCalls = new AtomicInteger();
        AtomicReference<byte[]> handed = new AtomicReference<>();
        store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
            @Override public byte[] key() {
                byte[] key = new byte[32];
                Arrays.fill(key, (byte) 7);
                handed.set(key);
                return key;
            }

            @Override public long generation() {
                return generationCalls.incrementAndGet() >= 5 ? 1L : 0L;
            }
        });
        IOException refused = assertThrows(IOException.class, store::initialize);
        assertTrue(refused.getMessage().contains("Record storage changed"));
        assertArrayEquals(new byte[32], handed.get());
        assertFalse(new File(root, "records.db").exists());
        assertFalse(new File(root, "initialized").exists());
    }

    @Test public void providerWipeAfterMarkerPreservesExistingDatabase() throws Exception {
        byte[] key = new byte[32];
        Arrays.fill(key, (byte) 7);
        try (EncryptedRecordStore seed = new EncryptedRecordStore(
                context, id, "offline", () -> key.clone())) {
            seed.initialize();
            seed.commit(Collections.singletonList(new Change(LOCAL, 0,
                Collections.singletonMap("hrt-events", "synthetic-marker-only"), Collections.emptyList())));
        }
        File marker = new File(root, "initialized");
        assertTrue(marker.delete());

        AtomicInteger generationCalls = new AtomicInteger();
        store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
            @Override public byte[] key() {
                return key.clone();
            }

            @Override public long generation() {
                return generationCalls.incrementAndGet() >= 5 ? 1L : 0L;
            }
        });
        IOException refused = assertThrows(IOException.class, store::initialize);
        assertTrue(refused.getMessage().contains("Record storage changed"));
        assertTrue(new File(root, "records.db").isFile());
        assertFalse(marker.exists());

        store = new EncryptedRecordStore(context, id, "offline", () -> key.clone());
        store.initialize();
        assertEquals("synthetic-marker-only", store.read(LOCAL).entries.get("hrt-events"));
        Arrays.fill(key, (byte) 0);
    }

    @Test public void anotherActorDatabaseIsPreservedWhenGenerationChanges() throws Exception {
        byte[] sharedKey = new byte[32];
        Arrays.fill(sharedKey, (byte) 7);
        CountDownLatch providerEntered = new CountDownLatch(1);
        CountDownLatch releaseProvider = new CountDownLatch(1);
        AtomicLong generation = new AtomicLong();
        store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
            @Override public byte[] key() throws Exception {
                providerEntered.countDown();
                if (!releaseProvider.await(5, TimeUnit.SECONDS)) {
                    throw new IOException("timed out");
                }
                return sharedKey.clone();
            }

            @Override public long generation() {
                return generation.get();
            }
        }, generation::incrementAndGet);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> opening = executor.submit(() -> {
                store.initialize();
                return null;
            });
            assertTrue(providerEntered.await(5, TimeUnit.SECONDS));

            EncryptedRecordStore other = new EncryptedRecordStore(
                    context, id, "offline", () -> sharedKey.clone());
            other.initialize();
            other.close();
            File databaseFile = new File(root, "records.db");
            byte[] before = DurableFiles.read(databaseFile, 4 * 1024 * 1024);

            releaseProvider.countDown();
            ExecutionException failure = assertThrows(
                    ExecutionException.class, () -> opening.get(5, TimeUnit.SECONDS));
            assertTrue(failure.getCause() instanceof IOException);
            assertTrue(failure.getCause().getMessage().contains("Record storage changed"));
            assertArrayEquals(before, DurableFiles.read(databaseFile, 4 * 1024 * 1024));
            assertTrue(new File(root, "initialized").isFile());

            store = new EncryptedRecordStore(context, id, "offline", () -> sharedKey.clone());
            store.initialize();
            assertEquals(0, store.read(LOCAL).entries.size());
        } finally {
            releaseProvider.countDown();
            executor.shutdownNow();
            Arrays.fill(sharedKey, (byte) 0);
        }
    }

    @Test public void providerRejectsInvalidKeysWithoutCreatingFiles() throws Exception {
        store = new EncryptedRecordStore(context, id, "offline", () -> new byte[31]);
        IOException shortKey = assertThrows(IOException.class, store::initialize);
        assertEquals("Invalid database key", shortKey.getMessage());
        assertFalse(new File(root, "records.db").exists());

        store = new EncryptedRecordStore(context, id, "offline", () -> new byte[32]);
        IOException zeroKey = assertThrows(IOException.class, store::initialize);
        assertEquals("Invalid database key", zeroKey.getMessage());
        assertFalse(new File(root, "records.db").exists());
        assertFalse(new File(root, "initialized").exists());
    }

    @Test public void wrongVaultKeyPreservesDatabase() throws Exception {
        writeLegacy("synthetic-wrong-vault");
        migrate();
        byte[] correct = unlockKey();
        File databaseFile = new File(root, "records.db");
        byte[] before = DurableFiles.read(databaseFile, 4 * 1024 * 1024);
        try {
            vault.destroy();
            byte[] wrong = new byte[32];
            Arrays.fill(wrong, (byte) 9);
            vault.createWithKey(passphrase(), duress(), wrong);
            Arrays.fill(wrong, (byte) 0);

            Exception error = assertThrows(Exception.class, this::providerStore);
            assertTrue(error instanceof android.database.sqlite.SQLiteException);
            assertEquals("Encrypted database unavailable; data preserved", error.getMessage());
            assertArrayEquals(before, DurableFiles.read(databaseFile, 4 * 1024 * 1024));

            vault.destroy();
            vault.createWithKey(passphrase(), duress(), correct);
        } finally {
            Arrays.fill(correct, (byte) 0);
            if (before != null) Arrays.fill(before, (byte) 0);
        }
        store = providerStore();
        assertEquals("synthetic-wrong-vault", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void restoreLegacyKeyRefusesAnExistingKeyFile() throws Exception {
        writeLegacy("synthetic-existing-key");
        assertThrows(IOException.class,
                () -> EncryptedRecordStore.restoreLegacyKey(context, id, "offline", new byte[32]));
    }

    @Test public void restoreLegacyKeyIsIdempotent() throws Exception {
        writeLegacy("synthetic-idempotent");
        migrate();
        byte[] key = unlockKey();
        try {
            EncryptedRecordStore.restoreLegacyKey(context, id, "offline", key);
            // A retry after a reported atomic-replace failure must verify and accept the same key.
            EncryptedRecordStore.restoreLegacyKey(context, id, "offline", key);
        } finally {
            Arrays.fill(key, (byte) 0);
        }
        store = new EncryptedRecordStore(context, id, "offline");
        store.initialize();
        assertEquals("synthetic-idempotent", store.read(LOCAL).entries.get("hrt-events"));
    }

    @Test public void duressWipesDatabaseAndRecreatesEmpty() throws Exception {
        byte[] initialKey = new byte[32];
        Arrays.fill(initialKey, (byte) 7);
        vault.createWithKey(passphrase(), duress(), initialKey);
        store = providerStore();
        store.commit(Collections.singletonList(new Change(LOCAL, 0,
            Collections.singletonMap("hrt-events", "synthetic-duress"), Collections.emptyList())));
        store.close();

        assertThrows(DuressException.class, () -> vault.unlock(duress()));
        assertFalse(vault.isConfigured());
        assertFalse(new File(root, "records.db").exists());

        PassphraseVault replacement = new PassphraseVault(context, vaultId);
        replacement.setWipeTarget(() -> delete(root));
        replacement.create(passphrase(), duress());
        vault = replacement;
        store = new EncryptedRecordStore(context, id, "offline", this::unlockKey);
        store.initialize();
        assertEquals(0, store.read(LOCAL).revision);
        assertTrue(store.read(LOCAL).entries.isEmpty());
    }

    @Test public void providerOpenDuringBlockedDisableFailsClosed() throws Exception {
        vault.create(passphrase(), null);
        byte[] databaseKey;
        try (UnlockedKey unlocked = vault.unlock(passphrase())) {
            databaseKey = unlocked.copyKey();
        }
        CountDownLatch consumerEntered = new CountDownLatch(1);
        CountDownLatch releaseConsumer = new CountDownLatch(1);
        CountDownLatch providerCalled = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> disabling = executor.submit(() -> {
                vault.disable(passphrase(), key -> {
                    consumerEntered.countDown();
                    if (!releaseConsumer.await(5, TimeUnit.SECONDS)) {
                        throw new IOException("timed out waiting for consumer release");
                    }
                });
                return null;
            });
            assertTrue(consumerEntered.await(5, TimeUnit.SECONDS));
            store = new EncryptedRecordStore(context, id, "offline", new RecordKeyProvider() {
                @Override public byte[] key() {
                    providerCalled.countDown();
                    return databaseKey.clone();
                }

                @Override public boolean isStillConfigured() {
                    return vault.isConfigured();
                }

                @Override public long generation() {
                    return PassphraseVault.wipeGeneration();
                }
            });
            Future<?> opening = executor.submit(() -> {
                store.initialize();
                return null;
            });
            assertTrue(providerCalled.await(5, TimeUnit.SECONDS));
            releaseConsumer.countDown();
            ExecutionException failure = assertThrows(
                    ExecutionException.class, () -> opening.get(5, TimeUnit.SECONDS));
            assertTrue(failure.getCause() instanceof IOException);
            assertFalse(new File(root, "records.db").exists());
            disabling.get(5, TimeUnit.SECONDS);
            assertFalse(vault.isConfigured());
        } finally {
            releaseConsumer.countDown();
            executor.shutdownNow();
            Arrays.fill(databaseKey, (byte) 0);
        }
    }

    @Test public void disableRestoresLegacyKey() throws Exception {
        writeLegacy("synthetic-disable");
        migrate();
        try (EncryptedRecordStore provider = providerStore()) {
            assertEquals("synthetic-disable", provider.read(LOCAL).entries.get("hrt-events"));
        }
        vault.disable(passphrase(), key -> EncryptedRecordStore.restoreLegacyKey(context, id, "offline", key));
        assertFalse(vault.isConfigured());
        assertTrue(new File(root, "key.sealed").isFile());
        store = new EncryptedRecordStore(context, id, "offline");
        store.initialize();
        assertEquals("synthetic-disable", store.read(LOCAL).entries.get("hrt-events"));
    }
}
