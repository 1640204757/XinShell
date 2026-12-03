//go:build windows

package crypto

import (
	"fmt"

	"golang.org/x/sys/windows"
)

// ReplaceFileAtomic atomically replaces dst with src on Windows, overwriting dst if it already exists.
func ReplaceFileAtomic(src, dst string) error {
	srcPtr, err := windows.UTF16PtrFromString(src)
	if err != nil {
		return err
	}
	dstPtr, err := windows.UTF16PtrFromString(dst)
	if err != nil {
		return err
	}
	flags := uint32(windows.MOVEFILE_REPLACE_EXISTING | windows.MOVEFILE_WRITE_THROUGH)
	if err := windows.MoveFileEx(srcPtr, dstPtr, flags); err != nil {
		return fmt.Errorf("MoveFileEx(%s -> %s): %w", src, dst, err)
	}
	return nil
}
