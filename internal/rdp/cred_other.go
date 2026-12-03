//go:build !windows

package rdp

import "errors"

func writeWindowsCredential(target, username, password string, persistent bool) error {
	return errors.New("unsupported platform")
}

func deleteWindowsCredential(target string) error {
	return nil
}
