package org.askarys.hrttracker.updates;

import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.APK;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.APK_URL;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.DIGEST;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.METADATA;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.VERSION;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import androidx.core.content.FileProvider;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Exercises the real save against a file-backed provider, with failure at a specified I/O boundary. */
@SdkSuppress(minSdkVersion = 29) // ContentResolver.wrap(ContentProvider)
public final class ReleaseApkSaveTest {
    private static final Uri DOCUMENT = Uri.parse("content://apk-save.test/document/selected");
    private static final byte[] EXISTING = {7, 8, 9};
    @Rule public final TemporaryFolder cache =
        new TemporaryFolder(InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir());
    private final List<String> opens = new ArrayList<>();
    private ReleaseApkDownloads.Transfer transfer;
    private File selected;

    @Before public void stageVerifiedApk() throws Exception {
        selected = cache.newFile("selected.apk");
        Files.write(selected.toPath(), EXISTING);
        transfer = ReleaseApkDownloadsTest.using(cache.newFolder("staged"), chain -> {
            if (METADATA.equals(chain.request().url().toString())) {
                return ReleaseApkDownloadsTest.reply(chain, 200, ReleaseApkDownloadsTest.metadataBody(DIGEST));
            }
            assertEquals(APK_URL, chain.request().url().toString());
            return ReleaseApkDownloadsTest.reply(chain, 200, ReleaseApkDownloadsTest.apkBody(APK));
        }).forVersion(VERSION);
        transfer.stage();
    }

    @After public void closeTransfer() { if (transfer != null) transfer.close(); }

    @Test public void partialWriteIsClearedAndTheWriteExceptionSurvives() throws Exception {
        IOException full = new IOException("Synthetic volume full");
        ContentResolver resolver = provider(mode -> controlledWriter(
            ParcelFileDescriptor.open(selected, ParcelFileDescriptor.parseMode(mode)), () -> {
                assertEquals(1L, selected.length());
                throw full;
            }));
        assertSame(full, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
        assertEquals(Collections.singletonList("wt"), opens);
        assertTrue(selected.isFile());
        assertEquals(0, selected.length());
    }

    @Test public void retirementReturnsDuringABlockedWriteAndTheWorkerClearsItsOpenFile() throws Exception {
        CountDownLatch wrotePrefix = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        ContentResolver resolver = provider(mode -> controlledWriter(
            ParcelFileDescriptor.open(selected, ParcelFileDescriptor.parseMode(mode)), () -> {
                wrotePrefix.countDown();
                try {
                    assertTrue("Writer was never released", release.await(5, TimeUnit.SECONDS));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(interrupted);
                }
            }));
        ExecutorService worker = Executors.newSingleThreadExecutor();
        try {
            Future<IOException> saving = worker.submit(() ->
                assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
            assertTrue(wrotePrefix.await(5, TimeUnit.SECONDS));
            InstrumentationRegistry.getInstrumentation().runOnMainSync(transfer::close);
            assertFalse(saving.isDone());
            assertEquals(1L, selected.length());
            release.countDown();
            assertEquals("APK download was closed.", saving.get(5, TimeUnit.SECONDS).getMessage());
            assertEquals(Collections.singletonList("wt"), opens);
            assertTrue(selected.isFile());
            assertEquals(0L, selected.length());
        } finally {
            release.countDown();
            worker.shutdownNow();
        }
    }

    @Test public void retiredReliablePipeWriterSignalsTheFailureToItsProvider() throws Exception {
        ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createReliablePipe();
        IOException stopped = new IOException("Interrupted pipe write");
        try (ParcelFileDescriptor reader = pipe[0]; ParcelFileDescriptor writer = pipe[1]) {
            ContentResolver resolver = provider(mode -> controlledWriter(writer, () -> {
                transfer.close();
                throw stopped;
            }));
            assertSame(stopped, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
            assertThrows(IOException.class, reader::checkError);
            assertEquals(Collections.singletonList("wt"), opens);
        }
    }

    @Test public void aPlainPipeKeepsBytesAlreadyDeliveredWhenItsWriterRetires() throws Exception {
        ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
        IOException stopped = new IOException("Interrupted pipe write");
        try (InputStream reader = new ParcelFileDescriptor.AutoCloseInputStream(pipe[0]);
             ParcelFileDescriptor writer = pipe[1]) {
            ContentResolver resolver = provider(mode -> controlledWriter(writer, () -> {
                transfer.close();
                throw stopped;
            }));
            assertSame(stopped, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
            writer.close();
            assertEquals(APK[0], reader.read());
            assertEquals(-1, reader.read());
            assertEquals(Collections.singletonList("wt"), opens);
        }
    }

    @Test public void abortingASlicePreservesTheBytesOutsideTheSelectedDocument() throws Exception {
        IOException stopped = new IOException("Interrupted slice write");
        ContentResolver resolver = provider(mode -> new AssetFileDescriptor(
            ParcelFileDescriptor.open(selected, ParcelFileDescriptor.MODE_READ_WRITE), 1, 1) {
            @Override public FileOutputStream createOutputStream() throws IOException {
                return new AssetFileDescriptor.AutoCloseOutputStream(this) {
                    @Override public void write(byte[] bytes, int offset, int length) throws IOException {
                        super.write(bytes, offset, 1);
                        transfer.close();
                        throw stopped;
                    }
                };
            }
        });
        assertSame(stopped, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
        assertEquals(Collections.singletonList("wt"), opens);
        assertArrayEquals(new byte[]{EXISTING[0], APK[0], EXISTING[2]}, Files.readAllBytes(selected.toPath()));
    }

    @Test public void retirementDuringReadbackLeavesALaterReplacementAlone() throws Exception {
        File replacement = cache.newFile("later-save");
        Files.write(replacement.toPath(), EXISTING);
        FileNotFoundException stopped = new FileNotFoundException("Interrupted provider readback");
        ContentResolver resolver = provider(mode -> {
            if ("r".equals(mode)) {
                transfer.close();
                assertTrue(replacement.renameTo(selected));
                throw stopped;
            }
            return descriptor(selected, mode);
        });
        assertSame(stopped, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
        assertEquals(Arrays.asList("wt", "r"), opens);
        assertArrayEquals(EXISTING, Files.readAllBytes(selected.toPath()));
    }

    @Test public void readbackFailureLeavesAReplacementUntouchedWhileTransferIsActive() throws Exception {
        File replacement = cache.newFile("later-save");
        Files.write(replacement.toPath(), EXISTING);
        FileNotFoundException unavailable = new FileNotFoundException("Interrupted provider readback");
        ContentResolver resolver = provider(mode -> {
            if ("r".equals(mode)) {
                assertTrue(replacement.renameTo(selected));
                throw unavailable;
            }
            return descriptor(selected, mode);
        });
        assertSame(unavailable, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
        assertArrayEquals(EXISTING, Files.readAllBytes(selected.toPath()));
        assertEquals(Arrays.asList("wt", "r"), opens);
    }

    @Test public void wrongDigestOnReadbackFailsVerificationWithoutTruncatingTheDocument() throws Exception {
        File corrupt = cache.newFile("provider-readback");
        byte[] bytes = APK.clone();
        bytes[0] ^= 1;
        Files.write(corrupt.toPath(), bytes);
        ContentResolver resolver = provider(mode -> descriptor("r".equals(mode) ? corrupt : selected, mode));
        IOException failure = assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT));
        assertEquals("APK does not match the published release.", failure.getMessage());
        assertEquals(Arrays.asList("wt", "r"), opens);
        assertArrayEquals(APK, Files.readAllBytes(selected.toPath()));
    }

    @Test public void failureToOpenTheExistingDestinationPreservesItsBytesAndOriginalException() throws Exception {
        FileNotFoundException denied = new FileNotFoundException("Synthetic write-open failure");
        ContentResolver resolver = provider(mode -> {
            if (opens.size() == 1) throw denied;
            return descriptor(selected, mode); // A second open would erase the existing bytes.
        });
        assertSame(denied, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
        assertEquals(Collections.singletonList("wt"), opens);
        assertArrayEquals(EXISTING, Files.readAllBytes(selected.toPath()));
    }

    @Test public void aReadOnlyHandleReturnedForWriteCannotEraseAnUntouchedExistingFile() throws Exception {
        ContentResolver resolver = provider(mode -> descriptor(selected, opens.size() == 1 ? "r" : mode));
        assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT));
        assertArrayEquals(EXISTING, Files.readAllBytes(selected.toPath()));
        assertEquals(Collections.singletonList("wt"), opens);
    }

    @Test public void failedReadbackPreservesTheProviderErrorAndWrittenBytes() throws Exception {
        FileNotFoundException original = new FileNotFoundException("Synthetic readback unavailable");
        ContentResolver resolver = provider(mode -> {
            if ("r".equals(mode)) throw original;
            return descriptor(selected, mode);
        });
        assertSame(original, assertThrows(IOException.class, () -> transfer.save(resolver, DOCUMENT)));
        assertEquals(Arrays.asList("wt", "r"), opens);
        assertArrayEquals(APK, Files.readAllBytes(selected.toPath()));
    }

    @Test public void invalidContentAuthorityIsRejectedBeforeOpeningTheProvider() {
        ContentResolver resolver = provider(mode -> { throw new AssertionError("Unexpected provider open"); });
        for (Uri invalid : Arrays.asList(null, Uri.parse("file://apk-save.test/document"),
            Uri.parse("content:/document"), Uri.parse("content:///document"))) {
            assertThrows(IOException.class, () -> transfer.save(resolver, invalid));
        }
        assertTrue(opens.isEmpty());
    }

    private interface OpenDocument {
        AssetFileDescriptor open(String mode) throws FileNotFoundException;
    }

    private ContentResolver provider(OpenDocument open) {
        return ContentResolver.wrap(new FileProvider() {
            @Override public AssetFileDescriptor openAssetFile(Uri uri, String mode) throws FileNotFoundException {
                assertEquals(DOCUMENT, uri);
                opens.add(mode);
                return open.open(mode);
            }
            @Override public int delete(Uri uri, String selection, String[] args) {
                throw new AssertionError("Unexpected deletion of a user-selected document");
            }
            @Override public Bundle call(String method, String arg, Bundle extras) {
                throw new AssertionError("Unexpected document operation " + method);
            }
        });
    }

    private static AssetFileDescriptor descriptor(File file, String mode) throws FileNotFoundException {
        return new AssetFileDescriptor(ParcelFileDescriptor.open(file, ParcelFileDescriptor.parseMode(mode)),
            0, AssetFileDescriptor.UNKNOWN_LENGTH);
    }

    private interface AfterFirstByte { void run() throws IOException; }

    private static AssetFileDescriptor controlledWriter(ParcelFileDescriptor fd, AfterFirstByte afterFirstByte) {
        return new AssetFileDescriptor(fd, 0, AssetFileDescriptor.UNKNOWN_LENGTH) {
            @Override public FileOutputStream createOutputStream() {
                return new ParcelFileDescriptor.AutoCloseOutputStream(fd) {
                    @Override public void write(byte[] buffer, int offset, int length) throws IOException {
                        super.write(buffer, offset, 1);
                        afterFirstByte.run();
                        super.write(buffer, offset + 1, length - 1);
                    }
                };
            }
        };
    }
}
