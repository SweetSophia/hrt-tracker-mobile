package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public class FileVaultStoreTest {
    private Context context;
    private String id;
    private File directory;
    private FileVaultStore store;

    @Before
    public void setUp() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        id = "test-" + UUID.randomUUID();
        directory = new File(context.getNoBackupFilesDir(), "passphrase-vault/" + id);
        store = new FileVaultStore(context, id);
    }

    @After
    public void tearDown() throws IOException {
        store.delete();
    }

    @Test
    public void writesReadsReplacesAndDeletes() throws Exception {
        assertFalse(store.exists());
        assertNull(store.read());

        byte[] first = new byte[] {1, 2, 3, 4};
        store.write(first);
        assertTrue(store.exists());
        assertArrayEquals(first, store.read());

        byte[] second = new byte[] {5, 6, 7};
        store.write(second);
        assertArrayEquals(second, store.read());

        FileVaultStore reopened = new FileVaultStore(context, id);
        assertArrayEquals(second, reopened.read());

        store.delete();
        assertFalse(store.exists());
        assertNull(store.read());
    }

    @Test
    public void rejectsOversizedWritesAndReads() throws Exception {
        assertThrows(IOException.class, () -> store.write(new byte[FileVaultStore.MAX_BYTES + 1]));

        directory.mkdirs();
        try (FileOutputStream output = new FileOutputStream(new File(directory, "vault.bin"))) {
            output.write(new byte[FileVaultStore.MAX_BYTES + 1]);
        }
        assertThrows(IOException.class, () -> store.read());
    }

    @Test
    public void deleteRemovesPendingFiles() throws Exception {
        directory.mkdirs();
        File pending = new File(directory, ".pending-leftover.vault");
        try (FileOutputStream output = new FileOutputStream(pending)) {
            output.write(new byte[] {1});
        }
        assertTrue(pending.isFile());

        store.delete();
        assertFalse(pending.exists());
    }

    @Test
    public void successfulWriteSweepsCrashOrphan() throws Exception {
        store.write(new byte[] {1});
        File orphan = new File(directory, ".pending-crash.vault");
        try (FileOutputStream output = new FileOutputStream(orphan)) {
            output.write(new byte[] {2, 3});
        }
        assertTrue(orphan.isFile());

        store.write(new byte[] {4, 5, 6});

        File[] files = directory.listFiles();
        assertEquals(1, files.length);
        assertEquals("vault.bin", files[0].getName());
        assertArrayEquals(new byte[] {4, 5, 6}, store.read());
    }

    @Test
    public void deleteCanBeRetriedAfterPendingFailure() throws Exception {
        store.write(new byte[] {1});
        File blocked = new File(directory, ".pending-blocked.vault");
        assertTrue(blocked.mkdir());
        try {
            assertThrows(IOException.class, store::delete);
            assertFalse(store.exists());
            assertTrue(blocked.delete());

            store.delete();
            assertFalse(blocked.exists());
        } finally {
            if (blocked.exists()) {
                assertTrue(blocked.delete());
            }
        }
    }

    @Test
    public void existsFailsClosedForNonRegularVaultPath() throws Exception {
        directory.mkdirs();
        File nonRegular = new File(directory, "vault.bin");
        assertTrue(nonRegular.mkdir());
        try {
            assertTrue(store.exists());
        } finally {
            assertTrue(nonRegular.delete());
        }
    }

    @Test
    public void deleteRemovesLiveVaultEvenWhenPendingSweepFails() throws Exception {
        store.write(new byte[] {1, 2, 3});
        File blocked = new File(directory, ".pending-blocked.vault");
        assertTrue(blocked.mkdir());
        try {
            assertThrows(IOException.class, store::delete);
            assertFalse(store.exists());
            assertFalse(new File(directory, "vault.bin").exists());
            assertTrue(blocked.isDirectory());
        } finally {
            assertTrue(blocked.delete());
        }
    }

    @Test
    public void deleteFailsClosedWhenVaultPathIsNotDirectory() throws Exception {
        String blockedId = "test-" + UUID.randomUUID();
        File blocked = new File(context.getNoBackupFilesDir(), "passphrase-vault/" + blockedId);
        File parent = blocked.getParentFile();
        assertTrue(parent.mkdirs() || parent.isDirectory());
        assertTrue(blocked.createNewFile());
        try {
            FileVaultStore invalid = new FileVaultStore(context, blockedId);
            assertThrows(IOException.class, invalid::delete);
        } finally {
            assertTrue(blocked.delete());
        }
    }

    @Test
    public void rejectsUnsafeIds() {
        assertThrows(IllegalArgumentException.class, () -> new FileVaultStore(context, "../escape"));
    }
}
