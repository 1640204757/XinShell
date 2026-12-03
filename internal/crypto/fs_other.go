//go:build !windows

package crypto

import "os"

// ReplaceFileAtomic atomically replaces dst with src on POSIX platforms.
func ReplaceFileAtomic(src, dst string) error {
	return os.Rename(src, dst)
}
