package crypto

import "testing"

func TestEncryptDecryptRoundTrip(t *testing.T) {
	secrets := []string{
		"",
		"s3cr3t-P@ssw0rd!",
		"中文密码测试-XinShell-2026",
		"-----BEGIN OPENSSH PRIVATE KEY-----\nline1\nline2\n-----END OPENSSH PRIVATE KEY-----",
	}
	for _, s := range secrets {
		enc, err := EncryptString(s)
		if err != nil {
			t.Fatalf("EncryptString(%q) failed: %v", s, err)
		}
		if s != "" && enc == s {
			t.Fatalf("expected encrypted value to differ from plaintext")
		}
		dec, err := DecryptString(enc)
		if err != nil {
			t.Fatalf("DecryptString failed: %v", err)
		}
		if dec != s {
			t.Fatalf("roundtrip mismatch: got %q, want %q", dec, s)
		}
	}
}
