package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class VaultIdTest {
    @Test
    public void acceptsSafeIds() {
        assertEquals("abc_123-X", VaultId.validate("abc_123-X"));
        assertEquals("a", VaultId.validate("a"));
        assertEquals("a".repeat(80), VaultId.validate("a".repeat(80)));
    }

    @Test
    public void rejectsNullEmptyAndOversizedIds() {
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate(null));
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate(""));
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("a".repeat(81)));
    }

    @Test
    public void rejectsPathAndControlCharacters() {
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("../records"));
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("a/b"));
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("a\\b"));
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("a b"));
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("a\u0000b"));
    }
}
