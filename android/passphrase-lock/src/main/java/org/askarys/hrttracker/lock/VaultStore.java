package org.askarys.hrttracker.lock;

import java.io.IOException;

interface VaultStore {
    /** Returns the stored envelope, or {@code null} when no vault exists. */
    byte[] read() throws IOException;

    void write(byte[] value) throws IOException;

    void delete() throws IOException;

    boolean exists();
}
