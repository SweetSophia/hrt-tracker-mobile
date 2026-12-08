package org.askarys.hrttracker.updates;

import android.util.JsonReader;
import android.util.JsonToken;
import java.io.IOException;
import java.io.Reader;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Selects the newest stable release that carries its matching APK. */
final class ReleaseCatalog {
    // Read one page at GitHub's maximum page size. Compare versions within that window.
    // The repository ID stays the same when its owner or name changes.
    private static final String API_RELEASES = "https://api.github.com/repositories/1466639463/releases";
    static final String RELEASES_URL = API_RELEASES + "?per_page=100";
    private static final String TAG_PREFIX = "android-v";
    private static final String APK_PREFIX = "hrt-tracker-";
    private static final String APK_SUFFIX = ".apk";
    private static final String COMPONENT = "(0|[1-9][0-9]{0,9})";
    private static final Pattern VERSION = Pattern.compile(COMPONENT + "\\." + COMPONENT + "\\." + COMPONENT);
    private static final Pattern SHA256 = Pattern.compile("sha256:([a-fA-F0-9]{64})");
    private static final Pattern BROWSER_RELEASE_ROOT =
        Pattern.compile("https://github\\.com/[A-Za-z0-9-]+/(?!\\.{1,2}/)[A-Za-z0-9_.-]+/releases");

    static final class ApkAsset {
        final String version;
        final String pageUrl;
        final String downloadUrl;
        final long size;
        final byte[] sha256;

        ApkAsset(String version, String pageUrl, String downloadUrl, long size, byte[] sha256) {
            this.version = version;
            this.pageUrl = pageUrl;
            this.downloadUrl = downloadUrl;
            this.size = size;
            this.sha256 = sha256;
        }
    }

    private record UploadedAsset(String url, long size, byte[] sha256) {}

    private ReleaseCatalog() {}

    /** Reads and closes a JSON catalog. Returns null when no usable Android release is listed. */
    static String selectLatest(Reader body) throws IOException {
        try (JsonReader json = new JsonReader(body)) {
            if (json.peek() != JsonToken.BEGIN_ARRAY) throw new IOException("Release catalog malformed.");
            String best = null;
            json.beginArray();
            while (json.hasNext()) {
                ApkAsset candidate = readRelease(json);
                if (candidate != null && (best == null || isNewer(candidate.version, best))) best = candidate.version;
            }
            json.endArray();
            if (json.peek() != JsonToken.END_DOCUMENT) throw new IOException("Release catalog malformed.");
            return best;
        }
    }

    static String taggedReleaseUrl(String version) {
        return isVersion(version) ? API_RELEASES + "/tags/" + TAG_PREFIX + version : null;
    }

    static String apkName(String version) {
        return isVersion(version) ? APK_PREFIX + version + APK_SUFFIX : null;
    }

    static ApkAsset readTaggedApk(Reader body, String version) throws IOException {
        ApkAsset asset = readTaggedRelease(body, version);
        if (asset.sha256 == null || asset.size <= 0) throw new IOException("No verifiable APK for this release.");
        return asset;
    }

    static String readTaggedReleasePage(Reader body, String version) throws IOException {
        return readTaggedRelease(body, version).pageUrl;
    }

    private static ApkAsset readTaggedRelease(Reader body, String version) throws IOException {
        try (JsonReader json = new JsonReader(body)) {
            ApkAsset asset = readRelease(json);
            if (json.peek() != JsonToken.END_DOCUMENT || asset == null || !asset.version.equals(version)) {
                throw new IOException("No matching Android release for this tag.");
            }
            return asset;
        }
    }

    private static ApkAsset readRelease(JsonReader json) throws IOException {
        if (json.peek() != JsonToken.BEGIN_OBJECT) {
            json.skipValue();
            return null;
        }
        String tag = null;
        String pageUrl = null;
        boolean published = false;
        boolean stable = false;
        Map<String, UploadedAsset> uploaded = Collections.emptyMap();
        json.beginObject();
        while (json.hasNext()) {
            switch (json.nextName()) {
                case "tag_name": tag = readString(json); break;
                case "html_url": pageUrl = readString(json); break;
                case "draft": published = readFalseFlag(json); break;
                case "prerelease": stable = readFalseFlag(json); break;
                case "assets": uploaded = readUploadedAssets(json); break;
                default: json.skipValue();
            }
        }
        json.endObject();
        if (!published || !stable || tag == null || !tag.startsWith(TAG_PREFIX)) return null;
        String version = tag.substring(TAG_PREFIX.length());
        String name = apkName(version);
        if (name == null || pageUrl == null) return null;
        String pageSuffix = "/tag/" + tag;
        if (!pageUrl.endsWith(pageSuffix)) return null;
        String releaseRoot = pageUrl.substring(0, pageUrl.length() - pageSuffix.length());
        if (!BROWSER_RELEASE_ROOT.matcher(releaseRoot).matches()) return null;
        // The pinned repository's response supplies the canonical name. Bind the asset to the same repository and tag.
        String downloadUrl = releaseRoot + "/download/" + tag + "/" + name;
        UploadedAsset asset = uploaded.get(name);
        if (asset == null || !downloadUrl.equals(asset.url())) return null;
        return new ApkAsset(version, pageUrl, downloadUrl, asset.size(), asset.sha256());
    }

    private static Map<String, UploadedAsset> readUploadedAssets(JsonReader json) throws IOException {
        if (json.peek() != JsonToken.BEGIN_ARRAY) {
            json.skipValue();
            return Collections.emptyMap();
        }
        Map<String, UploadedAsset> assets = new HashMap<>();
        json.beginArray();
        while (json.hasNext()) {
            if (json.peek() != JsonToken.BEGIN_OBJECT) {
                json.skipValue();
                continue;
            }
            String name = null;
            String state = null;
            String assetUrl = null;
            String digest = null;
            long size = -1;
            json.beginObject();
            while (json.hasNext()) {
                switch (json.nextName()) {
                    case "name": name = readString(json); break;
                    case "state": state = readString(json); break;
                    case "browser_download_url": assetUrl = readString(json); break;
                    case "digest": digest = readString(json); break;
                    case "size": size = readSize(json); break;
                    default: json.skipValue();
                }
            }
            json.endObject();
            if (!"uploaded".equals(state) || name == null || !name.startsWith(APK_PREFIX) || !name.endsWith(APK_SUFFIX))
                continue;
            if (assetUrl != null) assets.put(name, new UploadedAsset(assetUrl, size, readSha256(digest)));
        }
        json.endArray();
        return assets;
    }

    private static long readSize(JsonReader json) throws IOException {
        if (json.peek() != JsonToken.NUMBER) {
            json.skipValue();
            return -1;
        }
        try { return Long.parseLong(json.nextString()); }
        catch (NumberFormatException invalidSize) { return -1; }
    }

    private static byte[] readSha256(String digest) {
        if (digest == null) return null;
        Matcher match = SHA256.matcher(digest);
        if (!match.matches()) return null;
        String hex = match.group(1);
        byte[] bytes = new byte[32];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) ((Character.digit(hex.charAt(2 * i), 16) << 4) | Character.digit(hex.charAt(2 * i + 1), 16));
        }
        return bytes;
    }

    private static String readString(JsonReader json) throws IOException {
        if (json.peek() == JsonToken.STRING) return json.nextString();
        json.skipValue();
        return null;
    }

    private static boolean readFalseFlag(JsonReader json) throws IOException {
        if (json.peek() == JsonToken.BOOLEAN) return !json.nextBoolean();
        json.skipValue();
        return false;
    }

    static boolean isVersion(String version) { return triplet(version) != null; }

    static boolean isNewer(String candidate, String installed) {
        int[] left = triplet(candidate), right = triplet(installed);
        if (left == null || right == null) return false;
        for (int i = 0; i < left.length; i++) {
            if (left[i] != right[i]) return left[i] > right[i];
        }
        return false;
    }

    private static int[] triplet(String version) {
        if (version == null) return null;
        Matcher value = VERSION.matcher(version);
        if (!value.matches()) return null;
        try {
            return new int[] {Integer.parseInt(value.group(1)), Integer.parseInt(value.group(2)), Integer.parseInt(value.group(3))};
        } catch (NumberFormatException oversized) {
            return null;
        }
    }
}
