package org.askarys.hrttracker.updates;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import okhttp3.Interceptor;
import okhttp3.Protocol;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import okio.BufferedSource;
import okio.Okio;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public final class ReleaseApkDownloadsTest {
    static final String VERSION = "1.2.0";
    static final String METADATA = "https://api.github.com/repositories/1466639463/releases/tags/android-v1.2.0";
    static final String APK_URL = "https://github.com/SweetSophia/hrt-tracker-mobile/releases/download/android-v1.2.0/hrt-tracker-1.2.0.apk";
    private static final String CDN = "https://release-assets.githubusercontent.com/github-production-release-asset/example";
    static final byte[] APK = "synthetic APK\n".getBytes(StandardCharsets.UTF_8);
    static final String DIGEST = "sha256:1f57a3abc8bc5e63e9e676fa637837c30addb31987279ef1401cdf9e5a4c53c3";
    static final String WRONG_DIGEST = "sha256:0f57a3abc8bc5e63e9e676fa637837c30addb31987279ef1401cdf9e5a4c53c3";

    @Rule public final TemporaryFolder cache =
        new TemporaryFolder(InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir());

    @Test public void downloadsTheExactTagAssetThroughGitHubsReleaseCdn() throws Exception {
        List<String> requests = new ArrayList<>();
        ReleaseApkDownloads downloads = using(cache.getRoot(), chain -> {
            String url = chain.request().url().toString();
            requests.add(url);
            if (METADATA.equals(url)) return reply(chain, 200, metadataBody(DIGEST));
            if (APK_URL.equals(url)) return redirect(chain, CDN);
            assertEquals(CDN, url);
            return reply(chain, 200, apkBody(APK));
        });
        try (ReleaseApkDownloads.Transfer transfer = downloads.forVersion(VERSION)) {
            transfer.stage();
            File[] staged = cache.getRoot().listFiles();
            assertEquals(1, staged.length);
            try (BufferedSource input = Okio.buffer(Okio.source(staged[0]))) {
                assertArrayEquals(APK, input.readByteArray());
            }
        }
        assertEquals(Arrays.asList(METADATA, APK_URL, CDN), requests);
        assertEquals(0, cache.getRoot().list().length);
    }

    @Test public void downloadsAfterARenameFromThePinnedRepositoryId() throws Exception {
        String renamed = "https://github.com/SweetSophia/MiaoTracker/releases";
        String apkUrl = renamed + "/download/android-v1.2.0/hrt-tracker-1.2.0.apk";
        String renamedMetadata = metadata(DIGEST, renamed).toString();
        List<String> requests = new ArrayList<>();
        ReleaseApkDownloads downloads = using(cache.getRoot(), chain -> {
            String url = chain.request().url().toString();
            requests.add(url);
            if (METADATA.equals(url)) {
                return reply(chain, 200, ResponseBody.create(null, renamedMetadata));
            }
            if (apkUrl.equals(url)) return redirect(chain, CDN);
            assertEquals(CDN, url);
            return reply(chain, 200, apkBody(APK));
        });
        try (ReleaseApkDownloads.Transfer transfer = downloads.forVersion(VERSION)) {
            transfer.stage();
            assertEquals(1, cache.getRoot().listFiles().length);
        }
        assertEquals(Arrays.asList(METADATA, apkUrl, CDN), requests);
        assertEquals(0, cache.getRoot().list().length);
    }

    @Test public void rejectsUnverifiableTagMetadataBeforeRequestingAnApk() throws Exception {
        JSONObject badName = alteredAsset("name", "hrt-tracker-2.0.0.apk");
        JSONObject badUrl = alteredAsset("browser_download_url", "https://example.invalid/hrt-tracker-1.2.0.apk");
        for (JSONObject invalid : Arrays.asList(
            metadata(DIGEST).put("tag_name", "android-v1.2.1"),
            metadata(DIGEST).put("draft", true),
            metadata(DIGEST).put("prerelease", true),
            metadata(null),
            metadata("sha256:abcd"),
            alteredAsset("state", "starter"),
            alteredAsset("size", 0),
            badName, badUrl
        )) {
            ReleaseApkDownloads downloads = using(cache.getRoot(), chain -> {
                assertEquals(METADATA, chain.request().url().toString());
                return reply(chain, 200, ResponseBody.create(null, invalid.toString()));
            });
            try (ReleaseApkDownloads.Transfer transfer = downloads.forVersion(VERSION)) {
                assertThrows(invalid.toString(), IOException.class, transfer::stage);
                assertEquals(0, cache.getRoot().list().length);
            }
        }
    }

    @Test public void rejectsRedirectsOutsideGitHubsHttpsReleaseCdn() throws Exception {
        for (String location : Arrays.asList(
            "https://release-assets.githubusercontent.com.example.invalid/apk",
            "http://release-assets.githubusercontent.com/apk",
            "https://release-assets.githubusercontent.com:8443/apk",
            "https://username@release-assets.githubusercontent.com/apk"
        )) {
            ReleaseApkDownloads downloads = using(cache.getRoot(), chain -> {
                if (METADATA.equals(chain.request().url().toString())) return reply(chain, 200, metadataBody(DIGEST));
                assertEquals(APK_URL, chain.request().url().toString());
                return redirect(chain, location);
            });
            try (ReleaseApkDownloads.Transfer transfer = downloads.forVersion(VERSION)) {
                assertThrows(location, IOException.class, transfer::stage);
                assertEquals(0, cache.getRoot().list().length);
            }
        }
    }

    @Test public void rejectsShortOrOversizedBodiesEvenWithoutAContentLength() throws Exception {
        for (int length : new int[]{APK.length - 1, APK.length + 1}) {
            ReleaseApkDownloads downloads = using(cache.getRoot(), chain -> {
                if (METADATA.equals(chain.request().url().toString())) return reply(chain, 200, metadataBody(DIGEST));
                assertEquals(APK_URL, chain.request().url().toString());
                return reply(chain, 200, ResponseBody.create(null, -1, new Buffer().write(Arrays.copyOf(APK, length))));
            });
            try (ReleaseApkDownloads.Transfer transfer = downloads.forVersion(VERSION)) {
                assertThrows(IOException.class, transfer::stage);
                assertEquals(0, cache.getRoot().list().length);
            }
        }
    }

    @Test public void rejectsAPartialHttpResponseEvenWhenItsBytesMatch() throws Exception {
        ReleaseApkDownloads downloads = using(cache.getRoot(), chain -> {
            if (METADATA.equals(chain.request().url().toString())) return reply(chain, 200, metadataBody(DIGEST));
            assertEquals(APK_URL, chain.request().url().toString());
            return reply(chain, 206, apkBody(APK));
        });
        try (ReleaseApkDownloads.Transfer transfer = downloads.forVersion(VERSION)) {
            assertThrows(IOException.class, transfer::stage);
            assertEquals(0, cache.getRoot().list().length);
        }
    }

    static ReleaseApkDownloads using(File cache, Interceptor interceptor) {
        return new ReleaseApkDownloads(cache, GitHubReleaseFetcher.clientBuilder().addInterceptor(interceptor).build());
    }

    static ResponseBody metadataBody(String digest) {
        try {
            return ResponseBody.create(null, metadata(digest).toString());
        } catch (org.json.JSONException invalidFixture) {
            throw new AssertionError(invalidFixture);
        }
    }

    static ResponseBody apkBody(byte[] apk) { return ResponseBody.create(null, apk); }

    static Response reply(Interceptor.Chain chain, int code, ResponseBody body) {
        return new Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
            .code(code).message("Synthetic response").body(body).build();
    }

    private static Response redirect(Interceptor.Chain chain, String location) {
        return reply(chain, 302, apkBody(new byte[0])).newBuilder().header("Location", location).build();
    }

    private static JSONObject alteredAsset(String key, Object value) throws Exception {
        JSONObject release = metadata(DIGEST);
        release.getJSONArray("assets").getJSONObject(0).put(key, value);
        return release;
    }

    private static JSONObject metadata(String digest) throws org.json.JSONException {
        return metadata(digest, "https://github.com/SweetSophia/hrt-tracker-mobile/releases");
    }

    private static JSONObject metadata(String digest, String releaseRoot) throws org.json.JSONException {
        JSONObject asset = new JSONObject().put("name", "hrt-tracker-1.2.0.apk").put("state", "uploaded")
            .put("browser_download_url", releaseRoot + "/download/android-v1.2.0/hrt-tracker-1.2.0.apk")
            .put("digest", digest == null ? JSONObject.NULL : digest)
            .put("size", APK.length);
        return new JSONObject().put("tag_name", "android-v1.2.0").put("draft", false)
            .put("prerelease", false).put("html_url", releaseRoot + "/tag/android-v1.2.0")
            .put("assets", new JSONArray().put(asset));
    }
}
