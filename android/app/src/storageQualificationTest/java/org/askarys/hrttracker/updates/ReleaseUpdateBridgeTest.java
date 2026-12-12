package org.askarys.hrttracker.updates;

import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.APK;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.APK_URL;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.DIGEST;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.METADATA;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.VERSION;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.WRONG_DIGEST;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.apkBody;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.metadataBody;
import static org.askarys.hrttracker.updates.ReleaseApkDownloadsTest.reply;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiFunction;
import okhttp3.Call;
import okhttp3.Interceptor;
import okhttp3.Response;
import okio.BufferedSource;
import okio.Okio;
import org.askarys.hrttracker.spike.MainActivity;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * The authorized Capacitor bridge and activity-result handling with synthetic release responses.
 */
public final class ReleaseUpdateBridgeTest {
    private static final String DOWNLOAD_ERROR = "UPDATE_DOWNLOAD_UNAVAILABLE";
    private static final String SYNTHETIC_DOCUMENTS = "org.askarys.hrttracker.synthetic.documents";

    @Rule public final TemporaryFolder cache =
        new TemporaryFolder(InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir());

    @Test public void oversizedCatalogRejectsWithTheCatalogTooLargeCode() throws Exception {
        assertCheckRejectsWith("UPDATE_CATALOG_TOO_LARGE", () -> GitHubReleaseFetcher.readCatalog(
            ReleaseUpdatesTest.catalogWithChangelog(GitHubReleaseFetcher.MAX_BYTES + 1)));
    }

    @Test public void ordinaryFetchFailureRejectsWithTheCheckUnavailableCode() throws Exception {
        assertCheckRejectsWith("UPDATE_CHECK_UNAVAILABLE", () -> {
            throw new IOException("Synthetic release fetch failure.");
        });
    }

    @Test public void savesTheAuthorizedReleaseAfterTheCatalogRefreshesWhileChoosingAFile() throws Exception {
        ReleaseUpdateEngine engine = downloadEngine(() -> "1.3.0");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, engine, ReleaseUpdateBridgeTest::validRelease);
            Uri document = document("write");
            try (Picker picker = new Picker(Activity.RESULT_OK, document, () -> {
                try {
                    // This callback runs after the save intent is launched, but before its result.
                    assertEquals("1.3.0", engine.checkNow().state.availableVersion);
                } catch (IOException failure) {
                    throw new AssertionError(failure);
                }
            })) {
                assertOutcome("saved", download(plugin));
                assertArrayEquals(APK, readDocument(document));
                assertEquals("1.3.0", engine.state().availableVersion);
                Intent intent = picker.intent.get();
                assertNotNull(intent);
                assertTrue(intent.hasCategory(Intent.CATEGORY_OPENABLE));
                assertEquals("application/vnd.android.package-archive", intent.getType());
                assertEquals("hrt-tracker-1.2.0.apk", intent.getStringExtra(Intent.EXTRA_TITLE));
                assertEquals(0, intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                assertStagingEmpty();
            }
        }
    }

    @Test public void acceptsTheSelectedDocumentBeforeTheAppReportsForeground() throws Exception {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        IntentFilter filter = new IntentFilter(Intent.ACTION_CREATE_DOCUMENT);
        filter.addCategory(Intent.CATEGORY_OPENABLE);
        filter.addDataType("application/vnd.android.package-archive");
        // Hold the real system request pending without Android dispatching a result yet.
        Instrumentation.ActivityMonitor blockedPicker = instrumentation.addMonitor(filter, null, true);
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION),
                ReleaseUpdateBridgeTest::validRelease);
            RecordingCall call = download(plugin);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            while (blockedPicker.getHits() == 0 && System.nanoTime() < deadline) Thread.sleep(25);
            assertEquals(1, blockedPicker.getHits());
            assertEquals(1, call.settled.getCount());

            Uri document = document("write");
            ActivityResult result = new ActivityResult(Activity.RESULT_OK, new Intent().setData(document));
            Method callback = HrtReleaseUpdatesPlugin.class.getDeclaredMethod("saveSelectedApk",
                PluginCall.class, ActivityResult.class);
            callback.setAccessible(true);
            activity.onActivity(a -> {
                a.getBridge().getApp().fireStatusChange(false);
                assertFalse(a.getBridge().getApp().isActive());
                try {
                    callback.invoke(plugin, call, result);
                } catch (ReflectiveOperationException failure) {
                    throw new AssertionError(failure);
                }
            });
            assertOutcome("saved", call);
            assertArrayEquals(APK, readDocument(document));
            assertStagingEmpty();
        } finally {
            instrumentation.removeMonitor(blockedPicker);
        }
    }

    @Test public void successfulSaveOpensThePrivateApkAndKeepsItUntilTheInstallerReturns() throws Exception {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        Uri document = document("write");
        AtomicReference<Intent> installIntent = new AtomicReference<>();
        Instrumentation.ActivityMonitor installer = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                if (Intent.ACTION_VIEW.equals(intent.getAction())
                    && ReleaseApkDownloads.APK_MIME_TYPE.equals(intent.getType())) {
                    installIntent.set(intent);
                }
                return null;
            }
        };
        IntentFilter filter = new IntentFilter(Intent.ACTION_VIEW);
        filter.addDataScheme(ContentResolver.SCHEME_CONTENT);
        filter.addDataType(ReleaseApkDownloads.APK_MIME_TYPE);
        instrumentation.addMonitor(installer);
        Instrumentation.ActivityMonitor heldInstaller = instrumentation.addMonitor(filter, null, true);
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             Picker picker = new Picker(Activity.RESULT_OK, document, null)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION),
                ReleaseUpdateBridgeTest::validRelease);
            expectInstallableApk(plugin);
            RecordingCall call = download(plugin);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            while (heldInstaller.getHits() == 0 && System.nanoTime() < deadline) Thread.sleep(25);
            assertEquals(1, heldInstaller.getHits());
            assertNotNull(picker.intent.get());
            assertArrayEquals(APK, readDocument(document));
            Intent launched = installIntent.get();
            assertNotNull("The save must hand off the verified APK", launched);
            assertEquals(context.getPackageName() + ".fileprovider", launched.getData().getAuthority());
            assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, launched.getFlags());
            assertTrue(launched.getBooleanExtra(Intent.EXTRA_RETURN_RESULT, false));
            assertEquals(1, call.settled.getCount());
            // The original launch has returned. Android can still read the verified copy.
            assertArrayEquals(APK, readDocument(launched.getData()));

            Method callback = HrtReleaseUpdatesPlugin.class.getDeclaredMethod("installerClosed",
                PluginCall.class, ActivityResult.class);
            callback.setAccessible(true);
            activity.onActivity(a -> {
                try {
                    callback.invoke(plugin, call, new ActivityResult(Activity.RESULT_CANCELED, null));
                } catch (ReflectiveOperationException failure) {
                    throw new AssertionError(failure);
                }
            });
            assertOutcome("saved", call);
            assertStagingEmpty();
        } finally {
            instrumentation.removeMonitor(heldInstaller);
            instrumentation.removeMonitor(installer);
        }
    }

    private static void expectInstallableApk(HrtReleaseUpdatesPlugin plugin) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        BiFunction<File, String, Intent> prepareInstaller = (apk, version) -> {
            assertEquals(VERSION, version);
            return ReleaseApkInstaller.viewIntent(context, apk)
                .setComponent(new ComponentName(context, MainActivity.class));
        };
        pluginField("prepareInstaller").set(plugin, prepareInstaller);
    }

    @Test public void cancellingTheSavePickerAllowsAFreshVerifiedSave() throws Exception {
        AtomicInteger assetRequests = new AtomicInteger();
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION), chain -> {
                if (APK_URL.equals(chain.request().url().toString())) assetRequests.incrementAndGet();
                return validRelease(chain);
            });
            try (Picker cancel = new Picker(Activity.RESULT_CANCELED, null, null)) {
                assertOutcome("cancelled", download(plugin));
                assertNotNull(cancel.intent.get());
                assertStagingEmpty();
            }
            Uri document = document("write");
            try (Picker save = new Picker(Activity.RESULT_OK, document, null)) {
                assertOutcome("saved", download(plugin));
                assertNotNull(save.intent.get());
                assertArrayEquals(APK, readDocument(document));
                assertEquals(2, assetRequests.get());
                assertStagingEmpty();
            }
        }
    }

    @Test public void wrongDigestRejectsWithoutOfferingTheApkForSave() throws Exception {
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             Picker picker = new Picker(Activity.RESULT_CANCELED, null, null)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION), chain -> {
                if (METADATA.equals(chain.request().url().toString())) return reply(chain, 200, metadataBody(WRONG_DIGEST));
                assertEquals(APK_URL, chain.request().url().toString());
                return reply(chain, 200, apkBody(APK));
            });
            assertDownloadRejected(download(plugin));
            assertNull(picker.intent.get());
            assertStagingEmpty();
        }
    }

    @Test public void transportFailureRejectsWithoutOpeningThePickerAndAllowsRetry() throws Exception {
        AtomicInteger assetRequests = new AtomicInteger();
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             Picker picker = new Picker(Activity.RESULT_CANCELED, null, null)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION), chain -> {
                if (APK_URL.equals(chain.request().url().toString()) && assetRequests.incrementAndGet() == 1) {
                    throw new IOException("Synthetic transport failure during the asset request.");
                }
                return validRelease(chain);
            });
            assertDownloadRejected(download(plugin));
            assertNull(picker.intent.get());
            assertStagingEmpty();
            assertOutcome("cancelled", download(plugin));
            assertNotNull(picker.intent.get());
        }
    }

    @Test public void rejectsWhenDocumentReadbackDoesNotMatchTheVerifiedApk() throws Exception {
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             Picker picker = new Picker(Activity.RESULT_OK, document("wrong-content"), null)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION),
                ReleaseUpdateBridgeTest::validRelease);
            // The test provider accepts the write and returns different bytes when opened for reading.
            assertDownloadRejected(download(plugin));
            assertNotNull(picker.intent.get());
            assertStagingEmpty();
        }
    }

    @Test public void retirementCancelsTheInFlightTransferAndSettlesWithoutLaunchingThePicker() throws Exception {
        CountDownLatch transferring = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicReference<Call> transport = new AtomicReference<>();
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             Picker picker = new Picker(Activity.RESULT_CANCELED, null, null)) {
            HrtReleaseUpdatesPlugin plugin = attachDownloader(activity, downloadEngine(() -> VERSION), chain -> {
                if (METADATA.equals(chain.request().url().toString())) return reply(chain, 200, metadataBody(DIGEST));
                assertEquals(APK_URL, chain.request().url().toString());
                transport.set(chain.call());
                transferring.countDown();
                try {
                    if (!release.await(10, TimeUnit.SECONDS)) throw new IOException("Test did not release the transfer.");
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                    throw new IOException(stopped);
                }
                return reply(chain, 200, apkBody(APK));
            });
            RecordingCall pending = download(plugin);
            assertTrue(transferring.await(10, TimeUnit.SECONDS));
            assertEquals(1, pending.settled.getCount());
            assertNull(picker.intent.get());
            assertDownloadRejected(download(plugin)); // Concurrent calls cannot claim the active transfer's result.
            activity.moveToState(Lifecycle.State.DESTROYED);
            release.countDown();
            assertDownloadRejected(pending);
            assertTrue(transport.get().isCanceled());
            assertTrue(((ExecutorService) pluginField("downloadIo").get(plugin)).awaitTermination(5, TimeUnit.SECONDS));
            assertNull(picker.intent.get());
            assertStagingEmpty();
        } finally {
            release.countDown();
        }
    }

    private static ReleaseUpdateEngine downloadEngine(ReleaseUpdateEngine.ReleaseFetcher fetcher) {
        ReleaseUpdatesTest.FakePrefs prefs = new ReleaseUpdatesTest.FakePrefs();
        prefs.values.put(ReleaseUpdateEngine.KEY_AVAILABLE, VERSION);
        return new ReleaseUpdateEngine(prefs, System::currentTimeMillis, fetcher, "1.1.0");
    }

    private HrtReleaseUpdatesPlugin attachDownloader(ActivityScenario<MainActivity> activity, ReleaseUpdateEngine engine,
                                                    Interceptor interceptor) throws Exception {
        HrtReleaseUpdatesPlugin plugin = new HrtReleaseUpdatesPlugin();
        // Register with the real activity-result registry before the next start of the qualification activity.
        activity.moveToState(Lifecycle.State.CREATED);
        activity.onActivity(a -> a.getBridge().registerPluginInstance(plugin));
        injectEngine(plugin, engine);
        pluginField("downloads").set(plugin, ReleaseApkDownloadsTest.using(cache.getRoot(), interceptor));
        activity.moveToState(Lifecycle.State.RESUMED);
        waitForAuthorizedOrigin(activity);
        return plugin;
    }

    private static Response validRelease(Interceptor.Chain chain) {
        if (METADATA.equals(chain.request().url().toString())) return reply(chain, 200, metadataBody(DIGEST));
        assertEquals(APK_URL, chain.request().url().toString());
        return reply(chain, 200, apkBody(APK));
    }

    private static RecordingCall download(HrtReleaseUpdatesPlugin plugin) {
        RecordingCall call = new RecordingCall("downloadRelease", new JSObject().put("version", VERSION));
        plugin.downloadRelease(call);
        return call;
    }

    private static void assertOutcome(String outcome, RecordingCall call) throws Exception {
        assertTrue("downloadRelease did not settle", call.settled.await(15, TimeUnit.SECONDS));
        assertNull(call.code);
        assertEquals(outcome, call.data.getString("outcome"));
    }

    private static void assertDownloadRejected(RecordingCall call) throws Exception {
        assertTrue("downloadRelease did not settle", call.settled.await(15, TimeUnit.SECONDS));
        assertEquals(DOWNLOAD_ERROR, call.code);
        assertNull(call.data);
    }

    private void assertStagingEmpty() {
        assertEquals(0, cache.getRoot().list().length);
    }

    private static Uri document(String id) { return DocumentsContract.buildDocumentUri(SYNTHETIC_DOCUMENTS, id); }

    private static byte[] readDocument(Uri uri) throws IOException {
        ContentResolver resolver = InstrumentationRegistry.getInstrumentation().getTargetContext().getContentResolver();
        try (InputStream input = resolver.openInputStream(uri);
             BufferedSource source = Okio.buffer(Okio.source(input))) {
            return source.readByteArray();
        }
    }

    private static final class Picker extends Instrumentation.ActivityMonitor implements AutoCloseable {
        final AtomicReference<Intent> intent = new AtomicReference<>();
        private final int result;
        private final Uri uri;
        private final Runnable onLaunch;

        Picker(int result, Uri uri, Runnable onLaunch) {
            this.result = result;
            this.uri = uri;
            this.onLaunch = onLaunch;
            InstrumentationRegistry.getInstrumentation().addMonitor(this);
        }

        @Override public Instrumentation.ActivityResult onStartActivity(Intent launched) {
            if (!Intent.ACTION_CREATE_DOCUMENT.equals(launched.getAction())) return null;
            intent.set(launched);
            if (onLaunch != null) onLaunch.run();
            return new Instrumentation.ActivityResult(result, uri == null ? null : new Intent().setData(uri));
        }

        @Override public void close() {
            InstrumentationRegistry.getInstrumentation().removeMonitor(this);
        }
    }

    private static void assertCheckRejectsWith(String code, ReleaseUpdateEngine.ReleaseFetcher fetcher) throws Exception {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        assertTrue(instrumentation.getTargetContext().getPackageName().endsWith(".storagequalification"));
        AtomicInteger fetches = new AtomicInteger();
        ReleaseUpdateEngine engine = new ReleaseUpdateEngine(new ReleaseUpdatesTest.FakePrefs(), System::currentTimeMillis, () -> {
            fetches.incrementAndGet();
            return fetcher.fetchLatest();
        }, "1.0.0");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            HrtReleaseUpdatesPlugin plugin = new HrtReleaseUpdatesPlugin();
            try {
                waitForAuthorizedOrigin(activity);
                // The qualification app leaves update checks unregistered. Attach the
                // instance for this native call without exporting it to JavaScript.
                activity.onActivity(a -> {
                    plugin.setBridge(a.getBridge());
                    plugin.load();
                });
                injectEngine(plugin, engine);
                RecordingCall call = new RecordingCall("checkNow", new JSObject());
                plugin.checkNow(call);
                assertTrue("checkNow did not settle", call.settled.await(30, TimeUnit.SECONDS));
                // Prove the failure came from the fetcher, past the bundled-origin check.
                assertEquals("Expected one fetch from the bundled test page (WEB_MESSAGE_LISTENER supported: "
                    + WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) + ")", 1, fetches.get());
                assertEquals(code, call.code);
            } finally {
                instrumentation.runOnMainSync(plugin::handleOnDestroy);
            }
        }
    }

    /** Waits for the bundled WebView origin before calling the plugin. */
    private static void waitForAuthorizedOrigin(ActivityScenario<MainActivity> activity) throws Exception {
        AtomicReference<String> url = new AtomicReference<>();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
        while (System.nanoTime() < deadline) {
            activity.onActivity(a -> url.set(a.getBridge().getWebView().getUrl()));
            Uri parsed = Uri.parse(url.get() == null ? "" : url.get());
            if ("https".equals(parsed.getScheme()) && "localhost".equals(parsed.getHost())
                && parsed.getPort() == -1 && parsed.getUserInfo() == null) return;
            Thread.sleep(100);
        }
        fail("The WebView never reached the bundled https://localhost origin: " + url.get());
    }

    // Reflection is confined to the instrumentation APK, like BackupBridgeTest and ReleaseUpdatesTest.
    private static void injectEngine(HrtReleaseUpdatesPlugin plugin, ReleaseUpdateEngine engine) throws Exception {
        Field field = pluginField("engine");
        assertNotNull("The production load() did not create an engine", field.get(plugin));
        field.set(plugin, engine);
    }

    private static Field pluginField(String name) throws ReflectiveOperationException {
        Field field = HrtReleaseUpdatesPlugin.class.getDeclaredField(name);
        field.setAccessible(true);
        return field;
    }

    /** Records the settlement the real bridge would forward to JavaScript. */
    private static final class RecordingCall extends PluginCall {
        private final CountDownLatch settled = new CountDownLatch(1);
        private String code;
        private JSObject data;
        private RecordingCall(String method, JSObject options) {
            super(null, "HrtReleaseUpdates", UUID.randomUUID().toString(), method, options);
        }
        // Capture the overload called by the plugin directly.
        @Override public void reject(String reason, String rejectionCode) {
            reject(reason, rejectionCode, null, null);
        }
        @Override public void reject(String reason, String rejectionCode, Exception error, JSObject extra) {
            this.code = rejectionCode;
            settled.countDown();
        }
        @Override public void resolve(JSObject data) {
            this.data = data;
            settled.countDown();
        }
    }
}
