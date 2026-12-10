package org.askarys.hrttracker.lock;

import android.content.Context;

import java.io.File;
import java.io.IOException;

final class FileVaultStore implements VaultStore {
    static final int MAX_BYTES = 4096;

    private final File directory;
    private final File vault;

    FileVaultStore(Context context, String id) {
        String safeId = VaultId.validate(id);
        this.directory = new File(context.getNoBackupFilesDir(), "passphrase-vault/" + safeId);
        this.vault = new File(directory, "vault.bin");
    }

    @Override
    public byte[] read() throws IOException {
        return AtomicFiles.read(vault, MAX_BYTES);
    }

    @Override
    public void write(byte[] value) throws IOException {
        if (value.length > MAX_BYTES) {
            throw new IOException("Vault envelope is too large");
        }
        AtomicFiles.replace(vault, value);
    }

    @Override
    public void delete() throws IOException {
        IOException failure = null;
        File[] pending = null;
        if (AtomicFiles.directoryExists(directory)) {
            pending = directory.listFiles(
                    (dir, name) -> name.startsWith(".pending-") && name.endsWith(".vault"));
            if (pending == null) {
                failure = new IOException("Cannot inspect vault directory");
            }
        }
        if (pending != null) {
            for (File file : pending) {
                try {
                    AtomicFiles.remove(file);
                } catch (IOException error) {
                    failure = firstFailure(failure, error);
                }
            }
        }
        try {
            // Delete the live envelope last so a failed sweep cannot make a half-wipe look complete.
            AtomicFiles.remove(vault);
        } catch (IOException error) {
            failure = firstFailure(failure, error);
        }
        if (failure != null) {
            throw failure;
        }
    }

    private static IOException firstFailure(IOException first, IOException next) {
        if (first == null) {
            return next;
        }
        first.addSuppressed(next);
        return first;
    }

    @Override
    public boolean exists() throws IOException {
        return AtomicFiles.exists(vault);
    }
}
