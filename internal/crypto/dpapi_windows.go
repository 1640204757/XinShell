//go:build windows

package crypto

import (
	"encoding/base64"
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modCrypt32           = windows.NewLazySystemDLL("crypt32.dll")
	procCryptProtectData = modCrypt32.NewProc("CryptProtectData")
	procCryptUnprotect   = modCrypt32.NewProc("CryptUnprotectData")
)

type dataBlob struct {
	cbData uint32
	pbData *byte
}

func newBlob(d []byte) *dataBlob {
	if len(d) == 0 {
		return &dataBlob{}
	}
	return &dataBlob{
		cbData: uint32(len(d)),
		pbData: &d[0],
	}
}

func (b *dataBlob) toBytes() []byte {
	if b.cbData == 0 || b.pbData == nil {
		return nil
	}
	out := make([]byte, b.cbData)
	copy(out, unsafe.Slice(b.pbData, b.cbData))
	return out
}

// EncryptString encrypts plaintext using Windows DPAPI (current user scope) and returns base64.
func EncryptString(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	inBytes := []byte(plain)
	inBlob := newBlob(inBytes)
	var outBlob dataBlob

	const cryptProtectUIForbidden = 0x1
	r1, _, err := procCryptProtectData.Call(
		uintptr(unsafe.Pointer(inBlob)),
		0,
		0,
		0,
		0,
		uintptr(cryptProtectUIForbidden),
		uintptr(unsafe.Pointer(&outBlob)),
	)
	if r1 == 0 {
		return "", fmt.Errorf("DPAPI CryptProtectData failed: %w", err)
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(outBlob.pbData)))

	return "dpapi:" + base64.StdEncoding.EncodeToString(outBlob.toBytes()), nil
}

// DecryptString decrypts a DPAPI-protected base64 string.
func DecryptString(cipherText string) (string, error) {
	if cipherText == "" {
		return "", nil
	}
	const prefix = "dpapi:"
	if len(cipherText) <= len(prefix) || cipherText[:len(prefix)] != prefix {
		return cipherText, nil
	}
	raw, err := base64.StdEncoding.DecodeString(cipherText[len(prefix):])
	if err != nil {
		return "", fmt.Errorf("invalid base64 cipher: %w", err)
	}
	inBlob := newBlob(raw)
	var outBlob dataBlob

	const cryptProtectUIForbidden = 0x1
	r1, _, err := procCryptUnprotect.Call(
		uintptr(unsafe.Pointer(inBlob)),
		0,
		0,
		0,
		0,
		uintptr(cryptProtectUIForbidden),
		uintptr(unsafe.Pointer(&outBlob)),
	)
	if r1 == 0 {
		return "", fmt.Errorf("DPAPI CryptUnprotectData failed: %w", err)
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(outBlob.pbData)))

	return string(outBlob.toBytes()), nil
}
