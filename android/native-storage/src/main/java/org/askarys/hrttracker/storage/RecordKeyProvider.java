package org.askarys.hrttracker.storage;

/** Supplies the 32-byte database key while a passphrase vault is the key owner. */
public interface RecordKeyProvider {
    /**
     * Returns a copy of the database key. The store takes ownership of the returned array and
     * zeroes it after opening the database. The provider must return exactly 32 bytes.
     */
    byte[] key() throws Exception;
}
