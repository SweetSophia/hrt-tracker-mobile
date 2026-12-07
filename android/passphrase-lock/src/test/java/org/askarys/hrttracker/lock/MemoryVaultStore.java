package org.askarys.hrttracker.lock;

import java.io.IOException;
import java.util.Arrays;

final class MemoryVaultStore implements VaultStore {
    byte[] value;
    int writes;
    int deletes;
    boolean failWrite;
    boolean failDelete;

    @Override
    public byte[] read() {
        return value == null ? null : value.clone();
    }

    @Override
    public void write(byte[] newValue) throws IOException {
        if (failWrite) {
            throw new IOException("write failed");
        }
        value = newValue.clone();
        writes++;
    }

    @Override
    public void delete() throws IOException {
        if (failDelete) {
            throw new IOException("delete failed");
        }
        value = null;
        deletes++;
    }

    @Override
    public boolean exists() {
        return value != null;
    }

    void clear() {
        if (value != null) {
            Arrays.fill(value, (byte) 0);
            value = null;
        }
    }
}
