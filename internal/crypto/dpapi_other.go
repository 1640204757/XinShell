//go:build !windows

package crypto

import "encoding/base64"

// EncryptString provides a basic fallback on non-Windows platforms.
func EncryptString(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	return "b64:" + base64.StdEncoding.EncodeToString([]byte(plain)), nil
}

// DecryptString decodes the fallback representation on non-Windows platforms.
func DecryptString(cipherText string) (string, error) {
	if cipherText == "" {
		return "", nil
	}
	const prefix = "b64:"
	if len(cipherText) <= len(prefix) || cipherText[:len(prefix)] != prefix {
		return cipherText, nil
	}
	raw, err := base64.StdEncoding.DecodeString(cipherText[len(prefix):])
	if err != nil {
		return "", err
	}
	return string(raw), nil
}
