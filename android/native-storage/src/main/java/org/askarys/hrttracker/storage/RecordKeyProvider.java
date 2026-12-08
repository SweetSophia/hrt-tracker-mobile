package org.askarys.hrttracker.storage;

/** Supplies the 32-byte database key while a passphrase vault is the key owner. */
public interface RecordKeyProvider {
    /**
     * Returns a copy of the database key. The store takes ownership of the returned array and
     * zeroes it after opening the database. The provider must return exactly 32 bytes.
     */
    byte[] key() throws Exception;

    /**
     * Returns false when the key owner was wiped or otherwise changed while {@link #key()} was
     * resolving. The store checks this after key resolution and refuses to create a new database.
     * The default exists for simple test providers; a passphrase adapter should override it, for
     * example with {@code vault::isConfigured}.
     */
    default boolean isStillConfigured() {
        return true;
    }
}
