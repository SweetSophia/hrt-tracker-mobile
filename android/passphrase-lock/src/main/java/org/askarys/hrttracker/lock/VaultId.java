package org.askarys.hrttracker.lock;

final class VaultId {
    private VaultId() {}

    static String validate(String id) {
        if (id == null || id.isEmpty() || id.length() > 80) {
            throw new IllegalArgumentException("Invalid vault id");
        }
        for (int i = 0; i < id.length(); i++) {
            char c = id.charAt(i);
            boolean safe = (c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z')
                    || (c >= '0' && c <= '9')
                    || c == '_'
                    || c == '-';
            if (!safe) {
                throw new IllegalArgumentException("Invalid vault id");
            }
        }
        return id;
    }
}
