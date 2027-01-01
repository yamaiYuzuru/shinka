import java.io.File;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;

// Read the signing certificate without parsing localized keytool output.
class SigningCertificate {
    public static void main(String[] args) throws Exception {
        var store = KeyStore.getInstance(new File(args[0]),
                System.getenv("SHINKA_STORE_PASSWORD").toCharArray());
        var signers = new ArrayList<String>();
        var aliases = store.aliases();
        while (aliases.hasMoreElements()) {
            var alias = aliases.nextElement();
            if (store.entryInstanceOf(alias, KeyStore.PrivateKeyEntry.class)) {
                signers.add(alias);
            }
        }
        if (signers.size() != 1) {
            throw new IllegalArgumentException("Expected exactly one private signing key");
        }
        var certificate = store.getCertificate(signers.get(0));
        var digest = MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
        System.out.println(HexFormat.of().formatHex(digest));
    }
}
