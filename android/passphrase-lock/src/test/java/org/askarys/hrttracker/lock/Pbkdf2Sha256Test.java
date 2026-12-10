package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertEquals;

import java.nio.charset.StandardCharsets;

import org.junit.Test;

public class Pbkdf2Sha256Test {
    private final Pbkdf2Sha256 kdf = new Pbkdf2Sha256();

    @Test
    public void matchesKnownVectorForOneIteration() throws Exception {
        assertEquals(
                "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b",
                hex(kdf.derive("password".toCharArray(), salt("salt"), 1, 32)));
    }

    @Test
    public void matchesKnownVectorForTwoIterations() throws Exception {
        assertEquals(
                "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43",
                hex(kdf.derive("password".toCharArray(), salt("salt"), 2, 32)));
    }

    @Test
    public void matchesKnownVectorForUnicodePassphrase() throws Exception {
        assertEquals(
                "6964ef116378729fccff93e486f2c4ac2127e7830c6b4c17a9562a20191eebe5",
                hex(kdf.derive("päss🔐".toCharArray(), salt("0123456789abcdef"), 3, 32)));
    }

    @Test
    public void supportsLengthsLongerThanOneBlock() throws Exception {
        assertEquals(
                "ae4d0c95af6b46d32d0adff928f06dd02a303f8e",
                hex(kdf.derive("password".toCharArray(), salt("salt"), 2, 20)));
        assertEquals(
                "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43"
                        + "830651afcb5c862f0b249bd031f7a67520d136470f5ec271ece91c07773253d9",
                hex(kdf.derive("password".toCharArray(), salt("salt"), 2, 64)));
    }

    private static byte[] salt(String value) {
        return value.getBytes(StandardCharsets.US_ASCII);
    }

    private static String hex(byte[] value) {
        StringBuilder output = new StringBuilder(value.length * 2);
        for (byte item : value) {
            output.append(String.format("%02x", item & 0xff));
        }
        return output.toString();
    }
}
