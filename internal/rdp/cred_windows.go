//go:build windows

package rdp

import (
	"fmt"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modAdvapi32    = windows.NewLazySystemDLL("advapi32.dll")
	procCredWriteW = modAdvapi32.NewProc("CredWriteW")
	procCredDelete = modAdvapi32.NewProc("CredDeleteW")
)

const (
	credTypeGeneric        = 1
	credPersistLocalMac    = 2
	credPersistSessionOnly = 1
)

type winCredential struct {
	Flags              uint32
	Type               uint32
	TargetName         *uint16
	Comment            *uint16
	LastWritten        windows.Filetime
	CredentialBlobSize uint32
	CredentialBlob     *byte
	Persist            uint32
	AttributeCount     uint32
	Attributes         uintptr
	TargetAlias        *uint16
	UserName           *uint16
}

// writeWindowsCredential writes RDP credentials directly into Windows Credential Manager
// via CredWriteW so passwords never appear in process command-line arguments.
func writeWindowsCredential(target, username, password string, persistent bool) error {
	targetPtr, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	userPtr, err := windows.UTF16PtrFromString(username)
	if err != nil {
		return err
	}
	utf16Pwd := utf16.Encode([]rune(password))
	pwdBytes := make([]byte, len(utf16Pwd)*2)
	for i, u := range utf16Pwd {
		pwdBytes[i*2] = byte(u)
		pwdBytes[i*2+1] = byte(u >> 8)
	}

	var blobPtr *byte
	if len(pwdBytes) > 0 {
		blobPtr = &pwdBytes[0]
	}

	persist := uint32(credPersistSessionOnly)
	if persistent {
		persist = credPersistLocalMac
	}

	cred := winCredential{
		Type:               credTypeGeneric,
		TargetName:         targetPtr,
		UserName:           userPtr,
		CredentialBlobSize: uint32(len(pwdBytes)),
		CredentialBlob:     blobPtr,
		Persist:            persist,
	}

	r1, _, callErr := procCredWriteW.Call(uintptr(unsafe.Pointer(&cred)), 0)
	if r1 == 0 {
		return fmt.Errorf("CredWriteW failed: %w", callErr)
	}
	return nil
}

func deleteWindowsCredential(target string) error {
	targetPtr, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	r1, _, callErr := procCredDelete.Call(uintptr(unsafe.Pointer(targetPtr)), credTypeGeneric, 0)
	if r1 == 0 {
		return callErr
	}
	return nil
}
