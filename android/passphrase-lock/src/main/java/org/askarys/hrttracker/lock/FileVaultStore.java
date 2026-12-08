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
        File[] pending = null;
        if (AtomicFiles.directoryExists(directory)) {
            pending = directory.listFiles(
                    (dir, name) -> name.startsWith(".pending-") && name.endsWith(".vault"));
            if (pending == null) {
                throw new IOException("Cannot inspect vault directory");
            }
        }
        if (pending != null) {
            for (File file : pending) {
                AtomicFiles.remove(file);
            }
        }
        AtomicFiles.remove(vault);
    }

    @Override
    public boolean exists() {
        return vault.isFile();
    }
}
