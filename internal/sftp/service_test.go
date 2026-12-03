package sftp

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	pkgsftp "github.com/pkg/sftp"
)

func startInMemorySFTP(t *testing.T, rootDir string) *pkgsftp.Client {
	t.Helper()
	c1, c2 := net.Pipe()
	srv, err := pkgsftp.NewServer(c2, pkgsftp.WithServerWorkingDirectory(rootDir))
	if err != nil {
		t.Fatalf("NewServer failed: %v", err)
	}
	go func() {
		_ = srv.Serve()
		_ = srv.Close()
	}()
	client, err := pkgsftp.NewClientPipe(c1, c1)
	if err != nil {
		t.Fatalf("NewClientPipe failed: %v", err)
	}
	t.Cleanup(func() {
		_ = client.Close()
		_ = c1.Close()
		_ = c2.Close()
	})
	return client
}

func TestValidateRegularTargetAndCommitReplaceSafety(t *testing.T) {
	tmp := t.TempDir()
	client := startInMemorySFTP(t, tmp)

	// 1. Directory must never be overwritten by commitRemoteReplace
	dirPath := "existing-dir"
	if err := os.Mkdir(filepath.Join(tmp, "existing-dir"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(tmp, "existing-dir", "keep.txt"), []byte("important"), 0o644); err != nil {
		t.Fatal(err)
	}
	tmpUpload := ".upload.tmp"
	if err := os.WriteFile(filepath.Join(tmp, ".upload.tmp"), []byte("new-file"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := commitRemoteReplace(client, tmpUpload, dirPath); err == nil {
		t.Fatalf("expected commitRemoteReplace to reject overwriting directory")
	}
	// Verify directory and its contents remain untouched
	if data, err := os.ReadFile(filepath.Join(tmp, "existing-dir", "keep.txt")); err != nil || string(data) != "important" {
		t.Fatalf("directory content was damaged: data=%q err=%v", string(data), err)
	}

	// 2. Regular file replacement works cleanly and preserves target
	targetOS := filepath.Join(tmp, "config.yaml")
	targetRemote := "config.yaml"
	if err := os.WriteFile(targetOS, []byte("v1"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := commitRemoteReplace(client, tmpUpload, targetRemote); err != nil {
		t.Fatalf("expected regular file replace to succeed, got: %v", err)
	}
	got, err := os.ReadFile(targetOS)
	if err != nil || string(got) != "new-file" {
		t.Fatalf("expected updated content, got %q err=%v", string(got), err)
	}

	// 3. Remote SHA-256 hash helper & conflict detection (modified content AND renamed/deleted file)
	sum := sha256.Sum256([]byte("new-file"))
	expectedHex := hex.EncodeToString(sum[:])
	actualHex, err := hashRemoteFile(client, targetRemote)
	if err != nil || actualHex != expectedHex {
		t.Fatalf("hash mismatch: got %q want %q err=%v", actualHex, expectedHex, err)
	}

	// 3a. External content modification triggers CONFLICT on normal checked save
	if err := os.WriteFile(targetOS, []byte("external-edit"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := writeTextFileWithClient(client, targetRemote, []byte("my-draft"), expectedHex, false); err == nil || !strings.Contains(err.Error(), "CONFLICT:") {
		t.Fatalf("expected CONFLICT on external edit, got: %v", err)
	}

	// 3b. File renamed/removed remotely must ALSO trigger CONFLICT and must NOT recreate the old path
	movedOS := filepath.Join(tmp, "config.yaml.disabled")
	if err := os.Rename(targetOS, movedOS); err != nil {
		t.Fatal(err)
	}
	if err := writeTextFileWithClient(client, targetRemote, []byte("my-draft"), expectedHex, false); err == nil || !strings.Contains(err.Error(), "CONFLICT:") {
		t.Fatalf("expected CONFLICT when original file was renamed/deleted, got: %v", err)
	}
	if _, statErr := os.Stat(targetOS); !os.IsNotExist(statErr) {
		t.Fatalf("normal save must NOT recreate renamed/deleted path %s", targetOS)
	}

	// 3c. Explicit forceOverwrite=true is allowed to recreate the file
	if err := writeTextFileWithClient(client, targetRemote, []byte("recreated-by-user"), expectedHex, true); err != nil {
		t.Fatalf("expected forceOverwrite=true to succeed, got: %v", err)
	}
	if data, err := os.ReadFile(targetOS); err != nil || string(data) != "recreated-by-user" {
		t.Fatalf("unexpected recreated file content: %q err=%v", string(data), err)
	}

	// 4. Symlink target must be rejected (if OS permits creating symlinks in temp dir)
	linkOS := filepath.Join(tmp, "link.yaml")
	if err := os.Symlink(targetOS, linkOS); err == nil {
		if _, _, err := validateRegularTarget(client, "link.yaml", "在线编辑"); err == nil || !strings.Contains(err.Error(), "符号链接") {
			t.Fatalf("expected symlink rejection, got err=%v", err)
		}
		_ = io.Discard
	}

	// 5. RemoveChecked must NEVER escalate expectDir=false (file confirmation) to recursive directory deletion
	if err := removeWithClient(client, dirPath, false); err == nil || !strings.Contains(err.Error(), "TYPE_MISMATCH_DIR:") {
		t.Fatalf("expected TYPE_MISMATCH_DIR when deleting directory with expectDir=false, got: %v", err)
	}
	if data, err := os.ReadFile(filepath.Join(tmp, "existing-dir", "keep.txt")); err != nil || string(data) != "important" {
		t.Fatalf("directory contents must remain intact after rejected file-mode delete: data=%q err=%v", string(data), err)
	}
	// expectDir=true on a regular file must also be rejected
	if err := removeWithClient(client, targetRemote, true); err == nil || !strings.Contains(err.Error(), "TYPE_MISMATCH_FILE:") {
		t.Fatalf("expected TYPE_MISMATCH_FILE when deleting regular file with expectDir=true, got: %v", err)
	}
	// Explicit expectDir=true removes the directory cleanly
	if err := removeWithClient(client, dirPath, true); err != nil {
		t.Fatalf("expected explicit directory delete to succeed, got: %v", err)
	}
	if _, err := os.Stat(filepath.Join(tmp, "existing-dir")); !os.IsNotExist(err) {
		t.Fatalf("expected directory to be removed after explicit expectDir=true")
	}
}
