package org.askarys.hrttracker.lock;

import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;

final class AtomicFiles {
    private AtomicFiles() {}

    static byte[] read(File file, int maximum) throws IOException {
        StructStat stat = stat(file);
        if (stat == null) {
            return null;
        }
        if (!OsConstants.S_ISREG(stat.st_mode)) {
            throw new IOException("Vault file is not a regular file");
        }
        try (FileInputStream input = new FileInputStream(file);
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() > maximum - count) {
                    throw new IOException("Vault file is too large");
                }
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    static void replace(File file, byte[] value) throws IOException {
        File parent = file.getParentFile();
        if (parent == null) {
            throw new IOException("Vault path has no parent");
        }
        directory(parent);
        File temporary = File.createTempFile(".pending-", ".vault", parent);
        try {
            try (FileOutputStream output = new FileOutputStream(temporary)) {
                output.write(value);
                output.getFD().sync();
            }
            try {
                Os.rename(temporary.getAbsolutePath(), file.getAbsolutePath());
            } catch (ErrnoException error) {
                throw new IOException("Cannot replace vault file", error);
            }
            syncDirectory(parent);
        } finally {
            if (temporary.exists() && !temporary.delete()) {
                // The pending file is harmless and is removed on the next delete.
            }
        }
    }

    static void remove(File file) throws IOException {
        StructStat stat = stat(file);
        if (stat == null) {
            return;
        }
        if (!OsConstants.S_ISREG(stat.st_mode)) {
            throw new IOException("Cannot delete a non-regular vault file");
        }
        if (!file.delete()) {
            throw new IOException("Cannot delete vault file");
        }
        File parent = file.getParentFile();
        if (parent != null && directoryExists(parent)) {
            syncDirectory(parent);
        }
    }

    /** Returns false only when the path is absent; inspection failures fail closed. */
    static boolean directoryExists(File directory) throws IOException {
        StructStat stat = stat(directory);
        if (stat == null) {
            return false;
        }
        if (!OsConstants.S_ISDIR(stat.st_mode)) {
            throw new IOException("Vault path is not a directory");
        }
        return true;
    }

    private static StructStat stat(File file) throws IOException {
        try {
            return Os.lstat(file.getAbsolutePath());
        } catch (ErrnoException error) {
            if (error.errno == OsConstants.ENOENT) {
                return null;
            }
            throw new IOException("Cannot inspect vault path", error);
        }
    }

    /** Creates and durably anchors every missing ancestor before a file is written below it. */
    static void directory(File directory) throws IOException {
        if (!directory.isDirectory()) {
            File parent = directory.getParentFile();
            if (parent == null) throw new IOException("Vault path has no parent");
            directory(parent);
            if (!directory.mkdir() && !directory.isDirectory()) {
                throw new IOException("Cannot create vault directory");
            }
            syncDirectory(parent);
        }
        if (directory.getParentFile() != null) syncDirectory(directory.getParentFile());
    }

    static void syncDirectory(File directory) throws IOException {
        try {
            FileDescriptor descriptor = Os.open(directory.getAbsolutePath(), OsConstants.O_RDONLY, 0);
            try {
                Os.fsync(descriptor);
            } finally {
                Os.close(descriptor);
            }
        } catch (ErrnoException error) {
            throw new IOException("Cannot sync vault directory", error);
        }
    }
}
