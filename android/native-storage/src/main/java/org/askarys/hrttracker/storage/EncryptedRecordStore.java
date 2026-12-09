package org.askarys.hrttracker.storage;

import android.content.Context;
import android.database.Cursor;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import net.zetetic.database.sqlcipher.SQLiteDatabase;
import org.askarys.hrttracker.storage.RecordProtocol.Change;
import org.askarys.hrttracker.storage.RecordProtocol.Snapshot;

/** App-owned transactional record store; used by the qualification bridge only. */
public final class EncryptedRecordStore implements AutoCloseable {
    private static final byte[] INITIALIZED = "native-records-v1\n".getBytes(StandardCharsets.US_ASCII);
    private final File root;
    private final String identity;
    private final String backend;
    private final RecordKeyProvider keyProvider;
    private final Runnable afterOpen;
    private final Object initializationLock = new Object();
    private final AtomicLong closeGeneration = new AtomicLong();
    private volatile SQLiteDatabase database;

    private static final class LegacyKey {
        final byte[] key;
        final byte[] encoded;
        LegacyKey(byte[] key, byte[] encoded) { this.key = key; this.encoded = encoded; }
    }

    public EncryptedRecordStore(Context context, String id, String backend) {
        this(context, id, backend, null);
    }

    public EncryptedRecordStore(Context context, String id, String backend, RecordKeyProvider keyProvider) {
        this(context, id, backend, keyProvider, null);
    }

    /** Package-private seam for qualification tests that must pause after the database opens. */
    EncryptedRecordStore(Context context, String id, String backend, RecordKeyProvider keyProvider, Runnable afterOpen) {
        if (backend == null || backend.isEmpty()) throw new IllegalArgumentException("Missing backend identity");
        this.backend = backend;
        this.keyProvider = keyProvider;
        this.afterOpen = afterOpen;
        String storeId = StoreGuard.id(id);
        identity = context.getPackageName() + ".native-records." + storeId;
        root = new File(context.getNoBackupFilesDir(), "native-records/" + storeId);
    }

    /** Returns whether a published Keystore-sealed key is still present for this store. */
    public static boolean hasLegacyKey(Context context, String id) {
        String storeId = StoreGuard.id(id);
        return new File(context.getNoBackupFilesDir(), "native-records/" + storeId + "/key.sealed").isFile();
    }

    /**
     * Moves a Keystore-sealed key into the caller's passphrase vault. The legacy key file is removed
     * only after the consumer succeeds; a consumer that finds an existing vault must verify the
     * supplied key and return so an interrupted migration can be retried safely. The consumer must
     * durably persist the key (fsync/atomic rename) before returning. If the consumer throws after
     * a duress wipe, the legacy key file is deliberately preserved; the caller must remove it or
     * the whole store directory instead of letting the default constructor reopen a surviving DB.
     */
    public static void migrateLegacyKey(Context context, String id, String backend, LegacyKeyConsumer consumer) throws Exception {
        if (backend == null || backend.isEmpty()) throw new IllegalArgumentException("Missing backend identity");
        if (consumer == null) throw new IllegalArgumentException("Missing legacy key consumer");
        String storeId = StoreGuard.id(id);
        String identity = context.getPackageName() + ".native-records." + storeId;
        File root = new File(context.getNoBackupFilesDir(), "native-records/" + storeId);
        String keyIdentity = identity + ":" + RecordProtocol.quote(backend);
        LegacyKey legacy = StoreGuard.with(root, () -> {
            File keyFile = new File(root, "key.sealed");
            if (!keyFile.isFile()) throw new IOException("Legacy record key missing");
            byte[] encoded = DurableFiles.read(keyFile, 1024);
            byte[] key = new KeystoreEnvelope(identity).open(encoded, keyIdentity);
            if (key.length != 32) {
                Arrays.fill(key, (byte) 0);
                throw new IOException("Invalid database key");
            }
            return new LegacyKey(key, encoded);
        });
        byte[] handed = null;
        try {
            handed = legacy.key.clone();
            // Do not hold the store lock while calling into the vault: disable() may call
            // restoreLegacyKey() and take the same lock in the opposite order.
            consumer.accept(handed);
            StoreGuard.with(root, () -> {
                    File keyFile = new File(root, "key.sealed");
                    if (!keyFile.isFile()) return null;
                    byte[] current = DurableFiles.read(keyFile, 1024);
                    if (current == null) return null;
                    try {
                        if (!MessageDigest.isEqual(legacy.encoded, current)) {
                            throw new IOException("Legacy record key changed during migration");
                        }
                    } finally {
                        Arrays.fill(current, (byte) 0);
                    }
                    DurableFiles.remove(keyFile);
                    DurableFiles.cleanupPending(root);
                    return null;
            });
        } finally {
            if (handed != null) Arrays.fill(handed, (byte) 0);
            Arrays.fill(legacy.key, (byte) 0);
            Arrays.fill(legacy.encoded, (byte) 0);
        }
    }

    /**
     * Restores the default Keystore ownership after a passphrase vault has handed back its key.
     * This method is idempotent: if a key file already exists, it returns only when that file
     * wraps the same key, which allows a retry after an interrupted atomic replace.
     */
    public static void restoreLegacyKey(Context context, String id, String backend, byte[] key) throws Exception {
        if (backend == null || backend.isEmpty()) throw new IllegalArgumentException("Missing backend identity");
        if (key == null || key.length != 32) throw new IllegalArgumentException("Invalid database key");
        String storeId = StoreGuard.id(id);
        String identity = context.getPackageName() + ".native-records." + storeId;
        File root = new File(context.getNoBackupFilesDir(), "native-records/" + storeId);
        StoreGuard.with(root, () -> {
            File keyFile = new File(root, "key.sealed");
            String keyIdentity = identity + ":" + RecordProtocol.quote(backend);
            KeystoreEnvelope envelope = new KeystoreEnvelope(identity);
            if (keyFile.exists()) {
                byte[] encoded = DurableFiles.read(keyFile, 1024);
                if (encoded == null) throw new IOException("Legacy record key disappeared");
                byte[] existing = null;
                try {
                    existing = envelope.open(encoded, keyIdentity);
                    if (existing.length != 32 || !MessageDigest.isEqual(existing, key)) {
                        throw new IOException("Legacy record key already present");
                    }
                    DurableFiles.cleanupPending(root);
                    // Complete an earlier rename whose directory sync may have failed before this
                    // retry reports success and the caller deletes the vault.
                    DurableFiles.syncDirectory(root);
                    return null;
                } finally {
                    if (existing != null) Arrays.fill(existing, (byte) 0);
                    if (encoded != null) Arrays.fill(encoded, (byte) 0);
                }
            }
            DurableFiles.replace(keyFile, envelope.seal(key, keyIdentity, true));
            DurableFiles.cleanupPending(root);
            return null;
        });
    }

    /** Only called before any published key, database, journal or initialization marker exists. */
    private void recoverUnpublishedKey(File keyFile, List<File> pending, KeystoreEnvelope envelope, String aad) throws Exception {
        if (pending.isEmpty()) return;
        // The alias is created before the temporary file. Losing it is not an ordinary interrupted write.
        envelope.requireExistingKey();
        byte[] recovered = null, encodedKey = null;
        try {
            for (File file : pending) {
                byte[] encoded = DurableFiles.read(file, 1024);
                // A version-1 envelope of a 32-byte key is 72 bytes. A shorter unpublished file
                // cannot contain committed data: SQLite is never opened before key publication.
                if (encoded.length < 72) continue;
                byte[] candidate = envelope.open(encoded, aad);
                try {
                    if (candidate.length != 32 || (recovered != null && !MessageDigest.isEqual(recovered, candidate))) {
                        throw new IOException("Ambiguous unpublished database key; evidence preserved");
                    }
                    if (recovered == null) { recovered = candidate.clone(); encodedKey = encoded; }
                } finally { Arrays.fill(candidate, (byte) 0); }
            }
            if (recovered == null) {
                recovered = new byte[32];
                new SecureRandom().nextBytes(recovered);
                encodedKey = envelope.seal(recovered, aad, false);
            }
            // Preserve an authenticated complete key, including repeated crashes during this promotion.
            DurableFiles.replace(keyFile, encodedKey);
            for (File file : pending) DurableFiles.remove(file);
        } finally {
            if (recovered != null) Arrays.fill(recovered, (byte) 0);
        }
    }

    public void initialize() throws Exception {
        synchronized (initializationLock) {
            // Keep the fast path inside the lock. database becomes visible when it is assigned,
            // before authentication/schema validation finishes; an unlocked fast path could
            // report success while another initialize() is still validating and may fail.
            if (database != null) return;
            long generation = closeGeneration.get();
            // A provider may release the process lock while resolving the key. If another thread
            // wipes the store in that window, opening CREATE_IF_NECESSARY would mint a new database
            // under a key whose vault is already gone.
            boolean hadDatabase = new File(root, "records.db").exists();
            boolean hadMarker = new File(root, "initialized").exists();
            // Fail before unlocking the vault when a published legacy key still exists. A caller
            // that skipped the host startup guard must not trigger a duress wipe while the store
            // is about to reject the key anyway.
            if (keyProvider != null && hasPublishedSealedKey(root)) {
                throw new IOException("Legacy key still present; complete migrateLegacyKey first");
            }
            // Resolve the provider before taking the store lock. The provider may unlock the
            // passphrase vault (expensive KDF) and may trigger a duress wipe, which can remove
            // the store directory and its .lock file. Holding StoreGuard across that call is both
            // a lock-order inversion against disable() and unsafe during a wipe.
            byte[] providerKey = null;
            long providerGeneration = 0L;
            try {
                if (keyProvider != null) {
                    providerGeneration = keyProvider.generation();
                    providerKey = keyProvider.key();
                    if (providerKey == null) throw new IOException("Missing database key");
                    if (providerKey.length != 32 || isAllZero(providerKey)) {
                        throw new IOException("Invalid database key");
                    }
                    if (!keyProvider.isStillConfigured()
                            || keyProvider.generation() != providerGeneration) {
                        throw new IOException("Record storage changed during key resolution; data preserved");
                    }
                }
                final byte[] resolvedProviderKey = providerKey;
                final long resolvedProviderGeneration = providerGeneration;
                StoreGuard.with(root, () -> {
                    if (database != null) return null;
                    if (generation != closeGeneration.get()) {
                        throw new IOException("Store closed during initialization");
                    }
                    if (keyProvider != null && keyProvider.generation() != resolvedProviderGeneration) {
                        throw new IOException("Record storage changed during key resolution; data preserved");
                    }
                    File keyFile = new File(root, "key.sealed"), dbFile = new File(root, "records.db"), marker = new File(root, "initialized");
                    String[] artifacts = root.list((dir, name) -> name.startsWith("records.db") || name.endsWith(".sealed") || name.equals("initialized"));
                    if (artifacts == null) throw new IOException("Cannot inspect record storage");
                    List<File> pending = new ArrayList<>();
                    for (String name : artifacts) {
                        boolean unpublished = name.startsWith(".pending-") && name.endsWith(".sealed");
                        if (keyProvider != null && name.endsWith(".sealed") && !unpublished) {
                            throw new IOException("Legacy key still present; complete migrateLegacyKey first");
                        }
                        if (keyProvider == null && !keyFile.exists() && !unpublished) throw new IOException("Record key missing; data preserved");
                        if (!dbFile.exists() && name.startsWith("records.db")) throw new IOException("Database missing with recovery artifacts; evidence preserved");
                        if (unpublished) pending.add(new File(root, name));
                    }
                    if ((hadDatabase && !dbFile.isFile()) || (hadMarker && !marker.exists())) {
                        throw new IOException("Record storage changed during key resolution; data preserved");
                    }
                    if (marker.exists() && (!dbFile.isFile() || !Arrays.equals(INITIALIZED, DurableFiles.read(marker, 64)))) {
                        throw new IOException("Established database missing or initialization marker invalid");
                    }
                    KeystoreEnvelope envelope = new KeystoreEnvelope(identity);
                    String keyIdentity = identity + ":" + RecordProtocol.quote(backend);
                    byte[] key = null, rawKey = null;
                    boolean createdDatabase = false, createdMarker = false;
                    try {
                        if (keyProvider != null) {
                            key = resolvedProviderKey;
                            if (key == null) throw new IOException("Missing database key");
                        } else {
                            if (!keyFile.exists()) recoverUnpublishedKey(keyFile, pending, envelope, keyIdentity);
                            if (keyFile.exists()) key = envelope.open(DurableFiles.read(keyFile, 1024), keyIdentity);
                            else {
                                key = new byte[32];
                                new SecureRandom().nextBytes(key);
                                DurableFiles.replace(keyFile, envelope.seal(key, keyIdentity, true));
                            }
                        }
                        if (key.length != 32) throw new IOException("Invalid database key");
                        // Complete an earlier rename whose directory sync may have failed before returning.
                        DurableFiles.syncDirectory(root);
                        rawKey = new byte[67]; rawKey[0] = 'x'; rawKey[1] = '\''; rawKey[66] = '\'';
                        byte[] hex = "0123456789abcdef".getBytes(StandardCharsets.US_ASCII);
                        for (int i = 0; i < 32; i++) { rawKey[2 + 2 * i] = hex[(key[i] & 255) >>> 4]; rawKey[3 + 2 * i] = hex[key[i] & 15]; }
                        System.loadLibrary("sqlcipher");
                        int flags = SQLiteDatabase.OPEN_READWRITE | SQLiteDatabase.NO_LOCALIZED_COLLATORS;
                        createdDatabase = !dbFile.exists();
                        if (createdDatabase) flags |= SQLiteDatabase.CREATE_IF_NECESSARY;
                        // SQLCipher's default corruption handler can delete files. Always preserve them here.
                        database = SQLiteDatabase.openDatabase(dbFile.getAbsolutePath(), rawKey, null, flags,
                            (db, cause) -> { throw new android.database.sqlite.SQLiteException("Encrypted database unavailable; data preserved", cause); }, null);
                        if (afterOpen != null) afterOpen.run();
                        if (generation != closeGeneration.get()) {
                            throw new IOException("Store closed during initialization");
                        }
                        if (keyProvider != null && keyProvider.generation() != resolvedProviderGeneration) {
                            throw new IOException("Record storage changed during key resolution; data preserved");
                        }
                        scalar("SELECT count(*) FROM sqlite_master"); // Authenticate an existing database before changing it.
                        long version = scalar("PRAGMA user_version");
                        if (version > 1 || version < 0 || (version == 0 && marker.exists())) throw new IOException("Unsupported record schema");
                        if (!"4.17.0 community".equals(text("PRAGMA cipher_version"))) throw new IOException("Unqualified SQLCipher version");
                        if (!"delete".equals(text("PRAGMA journal_mode=DELETE"))) throw new IOException("Unexpected journal mode");
                        database.execSQL("PRAGMA synchronous=EXTRA");
                        database.setForeignKeyConstraintsEnabled(true);
                        if (scalar("PRAGMA synchronous") != 3 || scalar("PRAGMA foreign_keys") != 1) throw new IOException("Unsafe database settings");
                        if (version == 0) {
                            if (scalar("SELECT count(*) FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'") != 0) throw new IOException("Unknown initial schema");
                            database.beginTransaction();
                            try {
                                database.execSQL("CREATE TABLE namespaces (name TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991))");
                                database.execSQL("CREATE TABLE entries (namespace TEXT NOT NULL REFERENCES namespaces(name), key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(namespace,key))");
                                database.execSQL("PRAGMA user_version=1");
                                database.setTransactionSuccessful();
                            } finally { database.endTransaction(); }
                        }
                        // Reject missing columns/tables; never recreate an established schema.
                        try (Cursor ignored = database.rawQuery("SELECT n.name,n.revision,e.key,e.value FROM namespaces n LEFT JOIN entries e ON e.namespace=n.name LIMIT 0", (String[]) null)) {
                            ignored.getCount();
                        }
                        if (!marker.exists()) {
                            createdMarker = true;
                            DurableFiles.replace(marker, INITIALIZED);
                        }
                        if (keyProvider != null && keyProvider.generation() != resolvedProviderGeneration) {
                            throw new IOException("Record storage changed during key resolution; data preserved");
                        }
                        DurableFiles.cleanupPending(root);
                        return null;
                    } catch (Exception | LinkageError failure) {
                        if (database != null) {
                            try { database.close(); } catch (Exception closeFailure) { failure.addSuppressed(closeFailure); }
                            database = null;
                        }
                        if (createdDatabase || createdMarker) {
                            discardNewArtifacts(dbFile, createdDatabase, createdMarker, failure);
                        }
                        throw failure;
                    } finally {
                        if (key != null) Arrays.fill(key, (byte) 0);
                        if (rawKey != null) Arrays.fill(rawKey, (byte) 0);
                    }
                });
            } finally {
                if (providerKey != null) Arrays.fill(providerKey, (byte) 0);
            }
        }
    }

    private static boolean isAllZero(byte[] value) {
        int combined = 0;
        for (byte b : value) combined |= b;
        return combined == 0;
    }

    private static void discardNewArtifacts(
            File dbFile, boolean createdDatabase, boolean createdMarker, Throwable failure) {
        File parent = dbFile.getParentFile();
        if (createdDatabase) {
            removeIfPresent(dbFile, failure);
            removeIfPresent(new File(parent, dbFile.getName() + "-journal"), failure);
            removeIfPresent(new File(parent, dbFile.getName() + "-wal"), failure);
            removeIfPresent(new File(parent, dbFile.getName() + "-shm"), failure);
        }
        if (createdMarker) {
            removeIfPresent(new File(parent, "initialized"), failure);
        }
    }

    private static void removeIfPresent(File file, Throwable failure) {
        try {
            DurableFiles.remove(file);
        } catch (Exception cleanupFailure) {
            // The duress target may already have removed the directory. Keep the original failure
            // primary, but record that the newly created artifact may still exist.
            failure.addSuppressed(cleanupFailure);
        }
    }

    private static boolean hasPublishedSealedKey(File root) throws IOException {
        if (!root.isDirectory()) return false;
        String[] names = root.list((dir, name) -> name.endsWith(".sealed"));
        if (names == null) throw new IOException("Cannot inspect record storage");
        for (String name : names) {
            if (!name.startsWith(".pending-")) return true;
        }
        return false;
    }

    private void ready() {
        if (database == null) throw new IllegalStateException("Initialize record storage before use");
    }

    private String text(String query) throws IOException {
        try (Cursor cursor = database.rawQuery(query, (String[]) null)) {
            if (!cursor.moveToFirst()) throw new IOException("Missing database result");
            return cursor.getString(0);
        }
    }

    private long scalar(String query) throws IOException { return Long.parseLong(text(query)); }

    private long readRevision(String namespace) throws Exception {
        long revision = 0;
        try (Cursor cursor = database.rawQuery("SELECT revision FROM namespaces WHERE name=?", new String[] { namespace })) {
            if (cursor.moveToFirst()) {
                if (cursor.getType(0) != Cursor.FIELD_TYPE_INTEGER) throw new IOException("Invalid stored revision");
                revision = cursor.getLong(0);
            }
        }
        RecordProtocol.revision(revision);
        return revision;
    }

    /** Read a namespace revision without loading its record payload. */
    public long revision(String namespace) throws Exception {
        RecordProtocol.allowedKeys(namespace, backend);
        return StoreGuard.with(root, () -> { ready(); return readRevision(namespace); });
    }

    private Snapshot snapshot(String namespace) throws Exception {
        Set<String> keys = RecordProtocol.allowedKeys(namespace, backend);
        long revision = readRevision(namespace);
        Map<String, String> entries = new LinkedHashMap<>();
        try (Cursor cursor = database.rawQuery("SELECT key,value FROM entries WHERE namespace=?", new String[] { namespace })) {
            while (cursor.moveToNext()) {
                String key = RecordProtocol.unquote(cursor.getString(0)), value = RecordProtocol.unquote(cursor.getString(1));
                if (!keys.contains(key) || revision == 0 || entries.put(key, value) != null) throw new IOException("Invalid stored record");
                if (RecordProtocol.DEVICE_PREFERENCES.equals(namespace) && !RecordProtocol.isDeviceMode(value))
                    throw new IOException("Invalid stored record");
            }
        }
        return new Snapshot(revision, entries);
    }

    /** Reads do not adopt legacy storage or write defaults. */
    public Snapshot read(String namespace) throws Exception {
        return StoreGuard.with(root, () -> { ready(); return snapshot(namespace); });
    }

    public Map<String, Snapshot> commit(List<Change> changes) throws Exception {
        List<Change> batch = new ArrayList<>(changes);
        Set<String> unique = new HashSet<>();
        for (Change change : batch) {
            RecordProtocol.validate(change, backend);
            if (!unique.add(change.namespace)) throw new IllegalArgumentException("Duplicate record namespace");
        }
        return StoreGuard.with(root, () -> {
            ready();
            Map<String, Snapshot> result = new LinkedHashMap<>();
            database.beginTransaction();
            try {
                for (Change change : batch) {
                    Snapshot before = snapshot(change.namespace);
                    if (before.revision != change.expectedRevision) throw new RecordProtocol.StaleRevisionException();
                    boolean changed = !change.puts.isEmpty() || !change.removes.isEmpty();
                    if (changed && before.revision == RecordProtocol.MAX_REVISION) throw new IllegalStateException("Revision exhausted");
                    Map<String, String> entries = new LinkedHashMap<>(before.entries);
                    entries.putAll(change.puts);
                    for (String key : change.removes) entries.remove(key);
                    result.put(change.namespace, new Snapshot(before.revision + (changed ? 1 : 0), entries));
                }
                // Every revision and key has been checked before the first mutation.
                for (Change change : batch) {
                    if (change.puts.isEmpty() && change.removes.isEmpty()) continue;
                    database.execSQL("INSERT INTO namespaces(name,revision) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET revision=excluded.revision",
                        new Object[] { change.namespace, result.get(change.namespace).revision });
                    for (Map.Entry<String, String> entry : change.puts.entrySet()) {
                        database.execSQL("INSERT INTO entries(namespace,key,value) VALUES(?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET value=excluded.value",
                            new Object[] { change.namespace, RecordProtocol.quote(entry.getKey()), RecordProtocol.quote(entry.getValue()) });
                    }
                    for (String key : change.removes) database.execSQL("DELETE FROM entries WHERE namespace=? AND key=?", new Object[] { change.namespace, RecordProtocol.quote(key) });
                }
                database.setTransactionSuccessful();
            } finally { database.endTransaction(); }
            // No post-commit reads: acknowledgement is built inside the transaction and returned after commit durability.
            return Collections.unmodifiableMap(result);
        });
    }

    @Override public void close() throws Exception {
        closeGeneration.incrementAndGet();
        StoreGuard.with(root, () -> {
            if (database != null) { database.close(); database = null; }
            return null;
        });
    }
}
