package org.askarys.hrttracker.lock;

public interface KeyConsumer {
    /**
     * Receives a copy of the 32-byte database key. The caller zeroes the array after this method
     * returns. The implementation must durably persist the key (for example fsync plus atomic
     * rename) before returning; the vault is deleted immediately afterwards.
     */
    void accept(byte[] key) throws Exception;
}
