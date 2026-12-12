package org.askarys.hrttracker.updates;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.result.ActivityResult;
import androidx.lifecycle.Lifecycle;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.BiFunction;
import org.json.JSONObject;

/**
 * Release-update checks for the bundled Android release. Methods only
 * run from explicit calls; nothing fetches on lifecycle events by itself.
 */
@CapacitorPlugin(name = "HrtReleaseUpdates")
public final class HrtReleaseUpdatesPlugin extends Plugin {
    private static final String PREFS = "hrt_release_updates";
    private static final String DOWNLOAD_UNAVAILABLE = "UPDATE_DOWNLOAD_UNAVAILABLE";
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ExecutorService downloadIo = Executors.newSingleThreadExecutor();
    private volatile boolean destroyed;
    private boolean supported;
    private ReleaseUpdateEngine engine;
    private ReleaseApkDownloads downloads;
    private BiFunction<File, String, Intent> prepareInstaller;
    private PendingDownload pendingDownload; // Owned by the main thread.

    private static final class PendingDownload {
        final PluginCall call;
        final ReleaseApkDownloads.Transfer transfer;
        final String version;
        boolean installerOpen;
        Uri installerReadGrant;

        PendingDownload(PluginCall call, ReleaseApkDownloads.Transfer transfer, String version) {
            this.call = call;
            this.transfer = transfer;
            this.version = version;
        }
    }

    private interface DownloadWork { void run() throws IOException; }

    @Override public void load() {
        bridge.getWebView().removeJavascriptInterface("androidBridge");
        supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            && !bridge.getConfig().isUsingLegacyBridge() && bridge.getServerUrl() == null
            && bridge.getAllowedOriginRules().equals(Collections.singleton("https://localhost"));
        engine = new ReleaseUpdateEngine(new AndroidReleasePreferences(getContext(), PREFS),
            System::currentTimeMillis, new GitHubReleaseFetcher(), installedVersion(getContext()));
        downloads = new ReleaseApkDownloads(getContext());
        prepareInstaller = new ReleaseApkInstaller(getContext())::prepare;
    }

    private boolean allowed() {
        if (destroyed || !supported) return false;
        String url = bridge.getWebView().getUrl();
        Uri uri = Uri.parse(url == null ? "" : url);
        return "https".equals(uri.getScheme()) && "localhost".equals(uri.getHost())
            && uri.getPort() == -1 && uri.getUserInfo() == null;
    }

    @PluginMethod public void getState(PluginCall call) {
        onIo(call, () -> call.resolve(stateJson(engine.state())));
    }

    @PluginMethod public void setAutomatic(PluginCall call) {
        Object raw = call.getData().opt("enabled");
        if (!(raw instanceof Boolean)) { reject(call, "UPDATE_PREFERENCES_UNAVAILABLE"); return; }
        boolean enabled = (Boolean) raw;
        onIo(call, () -> {
            if (engine.setAutomatic(enabled)) call.resolve(stateJson(engine.state()));
            else reject(call, destroyed ? "UPDATE_CHECK_UNAVAILABLE" : "UPDATE_PREFERENCES_UNAVAILABLE");
        });
    }

    @PluginMethod public void checkNow(PluginCall call) { check(call, false); }

    @PluginMethod public void checkOnOpen(PluginCall call) { check(call, true); }

    @PluginMethod public void dismiss(PluginCall call) {
        String version = call.getString("version");
        onIo(call, () -> {
            if (engine.dismiss(version)) call.resolve(stateJson(engine.state()));
            else reject(call, destroyed ? "UPDATE_CHECK_UNAVAILABLE" : "UPDATE_NOTICE_UNAVAILABLE");
        });
    }

    @PluginMethod public void openRelease(PluginCall call) {
        onIo(call, () -> {
            String version = call.getString("version");
            String url = engine.canOpen(version) ? ReleaseCatalog.releasePageUrl(version) : null;
            if (url == null) { reject(call, "RELEASE_PAGE_UNAVAILABLE"); return; }
            bridge.executeOnMainThread(() -> launchReleasePage(call, url));
        });
    }

    @PluginMethod public void downloadRelease(PluginCall call) {
        String version = call.getString("version");
        bridge.executeOnMainThread(() -> {
            if (!allowed() || !bridge.getApp().isActive() || pendingDownload != null || !ReleaseCatalog.isVersion(version)) {
                reject(call, DOWNLOAD_UNAVAILABLE);
                return;
            }
            PendingDownload operation = new PendingDownload(call, downloads.forVersion(version), version);
            pendingDownload = operation;
            runDownload(operation, () -> {
                if (!engine.canDownload(version)) throw new IOException("The requested release is unavailable.");
                // A later catalog refresh can update the notice while the user saves this release.
                operation.transfer.stage();
                bridge.executeOnMainThread(() -> launchSavePicker(operation));
            });
        });
    }

    private void launchSavePicker(PendingDownload operation) {
        if (pendingDownload != operation) return;
        if (!allowed() || !bridge.getApp().isActive() || getActivity().isFinishing()) {
            finishDownload(operation, null);
            return;
        }
        try {
            startActivityForResult(operation.call, operation.transfer.saveIntent(), "saveSelectedApk");
        } catch (RuntimeException | LinkageError unavailable) {
            finishDownload(operation, null);
        }
    }

    @ActivityCallback private void saveSelectedApk(PluginCall call, ActivityResult result) {
        PendingDownload operation = pendingDownload;
        // A recreated activity has no verified APK or live request to resume.
        if (operation == null || operation.call != call) return;
        if (!allowed()) {
            finishDownload(operation, null);
        } else if (result.getResultCode() == Activity.RESULT_CANCELED) {
            finishDownload(operation, "cancelled");
        } else if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Uri uri = result.getData().getData();
            runDownload(operation, () -> {
                operation.transfer.save(getContext().getContentResolver(), uri);
                Intent installer = prepareInstaller.apply(operation.transfer.stagedApk(), operation.version);
                bridge.executeOnMainThread(() -> launchInstaller(operation, installer));
            });
        } else {
            finishDownload(operation, null);
        }
    }

    private void launchInstaller(PendingDownload operation, Intent installer) {
        if (pendingDownload != operation) return;
        if (installer != null && allowed() && bridge.getApp().isActive() && !getActivity().isFinishing()
            && getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
            try {
                // Older system installers can drop the temporary intent grant when staging the APK.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                    operation.installerReadGrant = installer.getData();
                    getContext().grantUriPermission(installer.getComponent().getPackageName(),
                        operation.installerReadGrant, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }
                operation.installerOpen = true;
                startActivityForResult(operation.call, installer, "installerClosed");
                return;
            } catch (RuntimeException | LinkageError unavailable) {
                operation.installerOpen = false;
            }
        }
        // The APK was saved even if the installer is unavailable or the app is in the background.
        finishDownload(operation, "saved");
    }

    @ActivityCallback private void installerClosed(PluginCall call, ActivityResult result) {
        PendingDownload operation = pendingDownload;
        if (operation == null || operation.call != call || !operation.installerOpen) return;
        operation.installerOpen = false;
        finishDownload(operation, "saved");
    }

    private void runDownload(PendingDownload operation, DownloadWork work) {
        try {
            downloadIo.execute(() -> {
                try {
                    work.run();
                } catch (IOException | RuntimeException | LinkageError unavailable) {
                    bridge.executeOnMainThread(() -> finishDownload(operation, null));
                }
            });
        } catch (RejectedExecutionException closed) {
            finishDownload(operation, null);
        }
    }

    private void finishDownload(PendingDownload operation, String outcome) {
        if (pendingDownload != operation) return;
        pendingDownload = null;
        if (!operation.installerOpen && operation.installerReadGrant != null) {
            try {
                getContext().revokeUriPermission(operation.installerReadGrant, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (RuntimeException ignored) {
                // The cache file is removed below even if the grant is already gone.
            }
        }
        operation.transfer.close(operation.installerOpen);
        try {
            if (outcome != null && allowed()) operation.call.resolve(new JSObject().put("outcome", outcome));
            else reject(operation.call, DOWNLOAD_UNAVAILABLE);
        } finally {
            bridge.releaseCall(operation.call);
        }
    }

    private void launchReleasePage(PluginCall call, String url) {
        if (!allowed() || !bridge.getApp().isActive()) { reject(call, "RELEASE_PAGE_UNAVAILABLE"); return; }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (RuntimeException unavailable) { reject(call, "RELEASE_PAGE_UNAVAILABLE"); }
    }

    private void check(PluginCall call, boolean automatic) {
        dispatch(call, network, automatic, () -> {
            try {
                ReleaseUpdateEngine.CheckResult result = automatic ? engine.checkOnOpen() : engine.checkNow();
                JSObject json = new JSObject();
                json.put("outcome", result.outcome.wireName);
                json.put("state", stateJson(result.state));
                call.resolve(json);
            } catch (GitHubReleaseFetcher.CatalogTooLargeException oversized) {
                reject(call, "UPDATE_CATALOG_TOO_LARGE");
            } catch (IOException unavailable) {
                reject(call, "UPDATE_CHECK_UNAVAILABLE");
            }
        });
    }

    private void onIo(PluginCall call, Runnable work) { dispatch(call, io, false, work); }

    private void dispatch(PluginCall call, ExecutorService executor, boolean foregroundOnly, Runnable work) {
        bridge.executeOnMainThread(() -> {
            if (!allowed() || (foregroundOnly && !bridge.getApp().isActive())) {
                reject(call, "UPDATE_CHECK_UNAVAILABLE");
                return;
            }
            try {
                executor.execute(() -> {
                    try {
                        if (!destroyed) work.run();
                        else reject(call, "UPDATE_CHECK_UNAVAILABLE");
                    } catch (RuntimeException | LinkageError unavailable) {
                        reject(call, "UPDATE_CHECK_UNAVAILABLE");
                    }
                });
            } catch (RejectedExecutionException closed) {
                reject(call, "UPDATE_CHECK_UNAVAILABLE");
            }
        });
    }

    static JSObject stateJson(ReleaseUpdateState state) {
        JSObject json = new JSObject();
        json.put("revision", state.revision);
        json.put("installedVersion", state.installedVersion);
        json.put("automatic", state.automatic);
        json.put("availableVersion", state.availableVersion == null ? JSONObject.NULL : state.availableVersion);
        json.put("dismissedVersion", state.dismissedVersion == null ? JSONObject.NULL : state.dismissedVersion);
        return json;
    }

    private static void reject(PluginCall call, String code) { call.reject("Release update request failed.", code); }

    private static String installedVersion(Context context) {
        try {
            String name = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            return name == null ? "—" : name;
        } catch (Exception unavailable) { return "—"; }
    }

    @Override protected Bundle saveInstanceState() { return null; }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        if (engine != null) engine.retire();
        if (pendingDownload != null) finishDownload(pendingDownload, null);
        downloadIo.shutdownNow();
        io.shutdown();
        network.shutdown();
    }
}
