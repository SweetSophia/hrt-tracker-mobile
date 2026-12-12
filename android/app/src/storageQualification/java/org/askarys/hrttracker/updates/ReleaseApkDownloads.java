package org.askarys.hrttracker.updates;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.system.ErrnoException;
import android.system.Os;
import android.text.TextUtils;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.HttpUrl;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** Streams a verified release into private cache before offering it to the system save picker. */
final class ReleaseApkDownloads {
    static final String APK_MIME_TYPE = "application/vnd.android.package-archive";
    private static final int MAX_REDIRECTS = 4;
    private static final String STAGING_PREFIX = "hrt-release-";

    private static final class Connection {
        private static final Call.Factory CLIENT = GitHubReleaseFetcher.clientBuilder()
            .readTimeout(30, TimeUnit.SECONDS)
            .callTimeout(10, TimeUnit.MINUTES)
            .build();
    }

    private final File cacheDir;
    private final Call.Factory transport;

    ReleaseApkDownloads(Context context) {
        this(context.getCacheDir(), request -> Connection.CLIENT.newCall(request));
    }

    ReleaseApkDownloads(File cacheDir, Call.Factory transport) {
        this.cacheDir = cacheDir;
        this.transport = transport;
    }

    Transfer forVersion(String version) { return new Transfer(version); }

    final class Transfer implements AutoCloseable {
        private final String version;
        private final CancellationSignal documentCancellation = new CancellationSignal();
        private volatile boolean closed;
        // The lock only protects ownership. Network and document I/O stay off the main thread.
        private Call request;
        private File stagedFile;
        private ReleaseCatalog.ApkAsset stagedAsset;

        private Transfer(String version) { this.version = version; }

        void stage() throws IOException {
            ReleaseCatalog.ApkAsset asset = readAsset();
            requireOpen();
            removeAbandonedStages();
            File file = File.createTempFile(STAGING_PREFIX, ".apk", cacheDir);
            boolean retained = false;
            try {
                download(asset, file);
                synchronized (this) {
                    requireOpen();
                    stagedFile = file;
                    stagedAsset = asset;
                    retained = true;
                }
            } finally {
                if (!retained) file.delete();
            }
        }

        Intent saveIntent() {
            return new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(APK_MIME_TYPE)
                .putExtra(Intent.EXTRA_TITLE, ReleaseCatalog.apkName(version));
        }

        synchronized File stagedApk() throws IOException {
            requireOpen();
            if (stagedFile == null) throw new IOException("No verified release is staged.");
            return stagedFile;
        }

        void save(ContentResolver resolver, Uri uri) throws IOException {
            if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())
                || TextUtils.isEmpty(uri.getAuthority())) {
                throw new IOException("No writable document was selected.");
            }
            File file;
            ReleaseCatalog.ApkAsset asset;
            synchronized (this) {
                requireOpen();
                file = stagedFile;
                asset = stagedAsset;
                if (file == null) throw new IOException("No verified release is staged.");
            }
            try (InputStream input = new FileInputStream(file);
                 AssetFileDescriptor document = openDocument(resolver, uri, "wt");
                 OutputStream output = document.createOutputStream()) {
                try {
                    copyAndVerify(input, output, asset);
                    requireOpen(); // Retirement during the final write still has access to this handle.
                } catch (IOException | RuntimeException failure) {
                    abortOpenWriter(document, failure);
                    throw failure;
                }
            }
            // Providers can expose different bytes after the writer closes. A later writable handle could
            // point to a replacement document, so a failed readback only fails the save.
            try (AssetFileDescriptor document = openDocument(resolver, uri, "r");
                 InputStream input = document.createInputStream()) {
                copyAndVerify(input, null, asset);
            }
        }

        /** Runs on the writing thread before closing the original handle, including during bridge teardown. */
        private void abortOpenWriter(AssetFileDescriptor document, Throwable failure) {
            ParcelFileDescriptor fd = document.getParcelFileDescriptor();
            try {
                // A bounded asset can be a slice of a larger file. Truncate only a whole, file-backed descriptor.
                if (document.getDeclaredLength() == AssetFileDescriptor.UNKNOWN_LENGTH && fd.getStatSize() >= 0) {
                    Os.ftruncate(fd.getFileDescriptor(), 0);
                }
            } catch (ErrnoException | RuntimeException cleanupFailure) {
                suppress(failure, cleanupFailure);
            }
            try {
                if (fd.canDetectErrors()) {
                    fd.closeWithError("APK save failed.");
                }
            } catch (IOException | RuntimeException cleanupFailure) {
                suppress(failure, cleanupFailure);
            }
        }

        private AssetFileDescriptor openDocument(ContentResolver resolver, Uri uri, String mode) throws IOException {
            requireOpen();
            AssetFileDescriptor document = resolver.openAssetFileDescriptor(uri, mode, documentCancellation);
            if (document == null) throw new IOException("The selected document is unavailable.");
            return document;
        }

        private ReleaseCatalog.ApkAsset readAsset() throws IOException {
            String url = ReleaseCatalog.taggedReleaseUrl(version);
            if (url == null) throw new IOException("Invalid Android release version.");
            Call metadata = beginRequest(GitHubReleaseFetcher.request(url, "application/vnd.github+json"));
            metadata.timeout().timeout(15, TimeUnit.SECONDS);
            try (Response response = metadata.execute()) {
                return GitHubReleaseFetcher.readTaggedApk(requireBody(response).byteStream(), version);
            }
        }

        private void download(ReleaseCatalog.ApkAsset asset, File file) throws IOException {
            Request next = GitHubReleaseFetcher.request(asset.downloadUrl, "application/octet-stream");
            for (int redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
                try (Response response = beginRequest(next).execute()) {
                    if (!response.isRedirect()) {
                        ResponseBody body = requireBody(response);
                        try (OutputStream output = new FileOutputStream(file)) {
                            copyAndVerify(body.byteStream(), output, asset);
                        }
                        return;
                    }
                    String location = response.header("Location");
                    HttpUrl redirect = location == null ? null : next.url().resolve(location);
                    if (!isReleaseCdn(redirect)) throw new IOException("Unexpected APK download redirect.");
                    next = next.newBuilder().url(redirect).build();
                }
            }
            throw new IOException("Too many APK download redirects.");
        }

        private synchronized Call beginRequest(Request next) throws IOException {
            requireOpen();
            request = transport.newCall(next);
            return request;
        }

        private void copyAndVerify(InputStream input, OutputStream output, ReleaseCatalog.ApkAsset asset)
            throws IOException {
            MessageDigest hash = sha256();
            byte[] buffer = new byte[32 * 1024];
            long remaining = asset.size;
            requireOpen();
            int read;
            while ((read = input.read(buffer)) != -1) {
                requireOpen();
                if (read > remaining) throw new IOException("APK exceeds the published asset size.");
                hash.update(buffer, 0, read);
                if (output != null) output.write(buffer, 0, read);
                remaining -= read;
            }
            if (remaining != 0 || !MessageDigest.isEqual(asset.sha256, hash.digest())) {
                throw new IOException("APK does not match the published release.");
            }
        }

        private void requireOpen() throws IOException {
            if (closed) throw new IOException("APK download was closed.");
        }

        @Override public void close() { close(false); }

        void close(boolean installerStillUsingApk) {
            Call call;
            File file;
            synchronized (this) {
                if (closed) return;
                closed = true;
                call = request;
                file = stagedFile;
                stagedFile = null;
                stagedAsset = null;
            }
            if (call != null) call.cancel();
            documentCancellation.cancel();
            if (file != null && !installerStillUsingApk) file.delete();
        }
    }

    // Updating the app can kill its process before an activity result arrives.
    private void removeAbandonedStages() {
        long oldest = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1);
        File[] files = cacheDir.listFiles((dir, name) -> name.startsWith(STAGING_PREFIX)
            && (name.endsWith(".apk") || name.endsWith(".part")));
        if (files == null) return;
        for (File file : files) {
            if (file.lastModified() < oldest) file.delete();
        }
    }

    private static void suppress(Throwable failure, Throwable cleanupFailure) {
        if (failure != cleanupFailure) failure.addSuppressed(cleanupFailure);
    }

    private static boolean isReleaseCdn(HttpUrl url) {
        return url != null && url.isHttps() && url.port() == 443
            && url.username().isEmpty() && url.password().isEmpty()
            && ("release-assets.githubusercontent.com".equals(url.host()) || "objects.githubusercontent.com".equals(url.host()));
    }

    private static ResponseBody requireBody(Response response) throws IOException {
        ResponseBody body = response.body();
        if (response.code() != 200 || body == null) throw new IOException("GitHub release request failed.");
        return body;
    }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException unavailable) { throw new IllegalStateException(unavailable); }
    }
}
