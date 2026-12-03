package sftp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"XinShell/internal/crypto"
	"XinShell/internal/model"
	"XinShell/internal/session"

	"github.com/google/uuid"
	pkgsftp "github.com/pkg/sftp"
)

const maxInlineEditSize = 2 * 1024 * 1024 // 2 MB

type activeTransfer struct {
	sessionID string
	cancel    context.CancelFunc
}

type pathLockEntry struct {
	mu   sync.Mutex
	refs int
}

// Service multiplexes SFTP operations over existing SSH sessions.
type Service struct {
	mu        sync.Mutex
	clients   map[string]*pkgsftp.Client
	transfers map[string]activeTransfer
	pathMu    sync.Mutex
	pathLocks map[string]*pathLockEntry
	manager   *session.Manager
	emit      session.Emitter
}

// NewService creates an SFTP service bound to the session manager.
func NewService(mgr *session.Manager, emit session.Emitter) *Service {
	return &Service{
		clients:   make(map[string]*pkgsftp.Client),
		transfers: make(map[string]activeTransfer),
		pathLocks: make(map[string]*pathLockEntry),
		manager:   mgr,
		emit:      emit,
	}
}

func (s *Service) lockPath(sessionID, cleanPath string) func() {
	key := sessionID + "\x00" + cleanPath
	s.pathMu.Lock()
	if s.pathLocks == nil {
		s.pathLocks = make(map[string]*pathLockEntry)
	}
	entry, ok := s.pathLocks[key]
	if !ok {
		entry = &pathLockEntry{}
		s.pathLocks[key] = entry
	}
	entry.refs++
	s.pathMu.Unlock()

	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		s.pathMu.Lock()
		entry.refs--
		if entry.refs == 0 {
			delete(s.pathLocks, key)
		}
		s.pathMu.Unlock()
	}
}

// Cleanup closes the cached SFTP client and cancels any in-flight transfers belonging to the closed session.
func (s *Service) Cleanup(sessionID string) {
	s.mu.Lock()
	c, ok := s.clients[sessionID]
	if ok {
		delete(s.clients, sessionID)
	}
	var toCancel []context.CancelFunc
	for tid, tr := range s.transfers {
		if tr.sessionID == sessionID {
			toCancel = append(toCancel, tr.cancel)
			delete(s.transfers, tid)
		}
	}
	s.mu.Unlock()

	for _, fn := range toCancel {
		if fn != nil {
			fn()
		}
	}
	if ok && c != nil {
		_ = c.Close()
	}
}

func (s *Service) getClient(sessionID string) (*pkgsftp.Client, error) {
	s.mu.Lock()
	if c, ok := s.clients[sessionID]; ok {
		s.mu.Unlock()
		return c, nil
	}
	s.mu.Unlock()

	sshClient, err := s.manager.GetSSHClient(sessionID)
	if err != nil {
		return nil, err
	}
	c, err := pkgsftp.NewClient(sshClient)
	if err != nil {
		return nil, fmt.Errorf("打开 SFTP 子系统失败: %w", err)
	}

	s.mu.Lock()
	if _, liveErr := s.manager.GetSSHClient(sessionID); liveErr != nil {
		s.mu.Unlock()
		_ = c.Close()
		return nil, liveErr
	}
	if existing, ok := s.clients[sessionID]; ok {
		s.mu.Unlock()
		_ = c.Close()
		return existing, nil
	}
	s.clients[sessionID] = c
	s.mu.Unlock()
	return c, nil
}

// ListDir returns sorted directory entries for the requested remote path.
func (s *Service) ListDir(sessionID, remotePath string) (model.DirListing, error) {
	c, err := s.getClient(sessionID)
	if err != nil {
		return model.DirListing{}, err
	}

	if remotePath == "" || remotePath == "." || remotePath == "~" {
		wd, wdErr := c.Getwd()
		if wdErr != nil {
			return model.DirListing{}, fmt.Errorf("获取远程默认目录失败: %w", wdErr)
		}
		remotePath = wd
	}
	if real, rErr := c.RealPath(remotePath); rErr == nil && real != "" {
		remotePath = real
	} else {
		remotePath = path.Clean(remotePath)
	}

	infos, err := c.ReadDir(remotePath)
	if err != nil {
		return model.DirListing{}, fmt.Errorf("读取目录失败 (%s): %w", remotePath, err)
	}

	entries := make([]model.FileEntry, 0, len(infos))
	for _, info := range infos {
		fullPath := path.Join(remotePath, info.Name())
		isDir := info.IsDir()
		// Resolve symlinks to check if they point to a directory for navigation UX
		if info.Mode()&os.ModeSymlink != 0 {
			if targetInfo, sErr := c.Stat(fullPath); sErr == nil && targetInfo.IsDir() {
				isDir = true
			}
		}
		entries = append(entries, model.FileEntry{
			Name:    info.Name(),
			Path:    fullPath,
			IsDir:   isDir,
			Size:    info.Size(),
			Mode:    info.Mode().String(),
			PermOct: fmt.Sprintf("%04o", info.Mode().Perm()),
			ModTime: info.ModTime().Unix(),
		})
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return entries[i].Name < entries[j].Name
	})

	return model.DirListing{
		CurrentPath: remotePath,
		Entries:     entries,
	}, nil
}

// validateRegularTarget ensures remotePath is not a directory, symlink, or special device.
// Returns (fileInfo, exists, err).
func validateRegularTarget(c *pkgsftp.Client, remotePath string, action string) (os.FileInfo, bool, error) {
	linfo, err := c.Lstat(remotePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, false, nil
		}
		// Some SFTP servers return custom status errors for not-found.
		var fxErr *pkgsftp.StatusError
		if errors.As(err, &fxErr) && fxErr.Code == uint32(pkgsftp.ErrSSHFxNoSuchFile) {
			return nil, false, nil
		}
		return nil, false, err
	}
	if linfo.Mode()&os.ModeSymlink != 0 {
		realTarget, rErr := c.RealPath(remotePath)
		if rErr == nil && realTarget != "" && realTarget != remotePath {
			return nil, true, fmt.Errorf("路径 %s 是符号链接（指向 %s），为避免破坏软链接关系，禁止直接%s，请前往真实目标路径操作", remotePath, realTarget, action)
		}
		return nil, true, fmt.Errorf("路径 %s 是符号链接，为避免破坏软链接关系，禁止直接%s", remotePath, action)
	}
	if linfo.IsDir() {
		return nil, true, fmt.Errorf("目标路径 %s 是目录，禁止用普通文件%s", remotePath, action)
	}
	if !linfo.Mode().IsRegular() {
		return nil, true, fmt.Errorf("路径 %s 不是普通文件（可能为设备或管道），禁止%s", remotePath, action)
	}
	return linfo, true, nil
}

func isPosixRenameUnsupported(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, pkgsftp.ErrSSHFxOpUnsupported) {
		return true
	}
	var fxErr *pkgsftp.StatusError
	if errors.As(err, &fxErr) && fxErr.Code == uint32(pkgsftp.ErrSSHFxOpUnsupported) {
		return true
	}
	low := strings.ToLower(err.Error())
	return strings.Contains(low, "unsupported") || strings.Contains(low, "not supported") || strings.Contains(low, "not implemented")
}

// enforceSafeTempPerms restricts tmpRemote to 0600 before any payload is written.
// If the server rejects Chmod, it verifies via Lstat that the temp file is no more permissive
// than origPerm (or 0600 for new files); otherwise it fails so restricted content is never exposed.
func enforceSafeTempPerms(c *pkgsftp.Client, tmpRemote string, hasOrig bool, origPerm os.FileMode) error {
	chmodErr := c.Chmod(tmpRemote, 0o600)
	if chmodErr == nil {
		return nil
	}
	maxAllowed := os.FileMode(0o600)
	if hasOrig {
		maxAllowed = origPerm & 0o777
	}
	linfo, statErr := c.Lstat(tmpRemote)
	if statErr != nil {
		return fmt.Errorf("无法校验临时文件权限且收紧权限失败 (%v): %w", chmodErr, statErr)
	}
	actual := linfo.Mode().Perm()
	if actual&^maxAllowed != 0 {
		return fmt.Errorf("无法收紧临时文件权限（当前 %04o 宽于允许上限 %04o），已中止写入以防敏感内容泄露: %w", actual, maxAllowed, chmodErr)
	}
	return nil
}

// ReadTextFile reads a UTF-8 remote regular text file up to 2MB for inline editing or AI inspection.
func (s *Service) ReadTextFile(sessionID, remotePath string) (string, error) {
	payload, err := s.ReadTextFileWithVersion(sessionID, remotePath)
	if err != nil {
		return "", err
	}
	return payload.Content, nil
}

// ReadTextFileWithVersion reads a UTF-8 remote regular file and returns its backend-computed SHA-256 digest.
func (s *Service) ReadTextFileWithVersion(sessionID, remotePath string) (model.TextFilePayload, error) {
	c, err := s.getClient(sessionID)
	if err != nil {
		return model.TextFilePayload{}, err
	}
	clean := path.Clean(remotePath)
	info, exists, err := validateRegularTarget(c, clean, "在线编辑")
	if err != nil {
		return model.TextFilePayload{}, err
	}
	if !exists {
		return model.TextFilePayload{}, os.ErrNotExist
	}
	if info.Size() > maxInlineEditSize {
		return model.TextFilePayload{}, fmt.Errorf("文件过大（%.2f MB），在线编辑限制 2 MB 以内，请先下载到本地查看", float64(info.Size())/1024/1024)
	}
	f, err := c.Open(clean)
	if err != nil {
		return model.TextFilePayload{}, err
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, maxInlineEditSize+1))
	if err != nil {
		return model.TextFilePayload{}, err
	}
	if len(data) > maxInlineEditSize {
		return model.TextFilePayload{}, errors.New("文件超过 2 MB 上限，拒绝截断读取，请先下载到本地查看")
	}
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return model.TextFilePayload{}, errors.New("该文件包含非 UTF-8 或二进制字节，为防止损坏禁止在线文本编辑")
	}
	sum := sha256.Sum256(data)
	return model.TextFilePayload{
		Content: string(data),
		SHA256:  hex.EncodeToString(sum[:]),
	}, nil
}

// WriteTextFile writes edited text via a restricted temp file and commits atomically while preserving permissions.
func (s *Service) WriteTextFile(sessionID, remotePath, content string) error {
	return s.WriteTextFileChecked(sessionID, remotePath, content, "", true)
}

// WriteTextFileChecked serializes writes per (sessionID, path) and verifies the backend SHA-256 version
// both before writing and immediately before committing unless forceOverwrite is explicitly true.
func (s *Service) WriteTextFileChecked(sessionID, remotePath, content, expectedSHA256 string, forceOverwrite bool) error {
	raw := []byte(content)
	if len(raw) > maxInlineEditSize {
		return errors.New("保存内容超过 2 MB 在线编辑限制")
	}
	if !forceOverwrite && strings.TrimSpace(expectedSHA256) == "" {
		return errors.New("缺少原文件版本摘要，拒绝执行非强制覆盖保存")
	}
	c, err := s.getClient(sessionID)
	if err != nil {
		return err
	}
	clean := path.Clean(remotePath)
	unlock := s.lockPath(sessionID, clean)
	defer unlock()

	return writeTextFileWithClient(c, clean, raw, expectedSHA256, forceOverwrite)
}

func writeTextFileWithClient(c *pkgsftp.Client, clean string, raw []byte, expectedSHA256 string, forceOverwrite bool) error {
	verifyVersion := func() (os.FileInfo, bool, error) {
		origInfo, hasOrig, err := validateRegularTarget(c, clean, "覆盖保存")
		if err != nil {
			return nil, false, err
		}
		if !forceOverwrite {
			if !hasOrig {
				return nil, false, errors.New("CONFLICT: 远程文件在打开后已被删除或重命名，为避免在旧路径意外重建已中止保存")
			}
			curHash, hErr := hashRemoteFile(c, clean)
			if hErr != nil {
				return nil, hasOrig, fmt.Errorf("校验远端文件版本失败: %w", hErr)
			}
			if !strings.EqualFold(curHash, expectedSHA256) {
				return nil, hasOrig, errors.New("CONFLICT: 远程文件在打开后已被其他程序修改，为避免覆盖他人改动已中止保存")
			}
		}
		return origInfo, hasOrig, nil
	}

	origInfo, hasOrig, err := verifyVersion()
	if err != nil {
		return err
	}
	var origPerm os.FileMode = 0o644
	if hasOrig {
		origPerm = origInfo.Mode().Perm()
	}

	dir, base := path.Split(clean)
	tmpRemote := path.Join(dir, fmt.Sprintf(".%s.xinshell.%s.tmp", base, uuid.NewString()[:8]))
	f, err := c.OpenFile(tmpRemote, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return fmt.Errorf("创建临时文件失败: %w", err)
	}
	// Restrict temp file permissions BEFORE writing any content so sensitive data is never exposed under a loose umask.
	if permErr := enforceSafeTempPerms(c, tmpRemote, hasOrig, origPerm); permErr != nil {
		_ = f.Close()
		_ = c.Remove(tmpRemote)
		return permErr
	}
	if _, err := f.Write(raw); err != nil {
		_ = f.Close()
		_ = c.Remove(tmpRemote)
		return fmt.Errorf("写入远程临时文件失败: %w", err)
	}
	if err := f.Close(); err != nil {
		_ = c.Remove(tmpRemote)
		return fmt.Errorf("刷盘远程临时文件失败: %w", err)
	}
	if hasOrig {
		if err := c.Chmod(tmpRemote, origPerm); err != nil {
			_ = c.Remove(tmpRemote)
			return fmt.Errorf("恢复原文件权限 (%04o) 失败，已中止覆盖以保留原文件: %w", origPerm, err)
		}
	}
	// Re-verify version immediately before commit to minimize the TOCTOU window.
	if !forceOverwrite {
		if _, _, err := verifyVersion(); err != nil {
			_ = c.Remove(tmpRemote)
			return err
		}
	}
	if err := commitRemoteReplace(c, tmpRemote, clean); err != nil {
		_ = c.Remove(tmpRemote)
		return fmt.Errorf("提交保存远程文件失败: %w", err)
	}
	return nil
}

func hashRemoteFile(c *pkgsftp.Client, remotePath string) (string, error) {
	f, err := c.Open(remotePath)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, maxInlineEditSize+1)); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// commitRemoteReplace prefers SFTP posix-rename@openssh.com (atomic replace without deleting target first).
func commitRemoteReplace(c *pkgsftp.Client, tmpRemote, dstRemote string) error {
	// Always verify destination type via Lstat first so directories, symlinks, and devices are never clobbered.
	_, exists, err := validateRegularTarget(c, dstRemote, "覆盖")
	if err != nil {
		return err
	}
	posErr := c.PosixRename(tmpRemote, dstRemote)
	if posErr == nil {
		return nil
	}
	if !exists {
		return c.Rename(tmpRemote, dstRemote)
	}
	if !isPosixRenameUnsupported(posErr) {
		return posErr
	}
	// Server explicitly lacks posix-rename@openssh.com and target is a confirmed regular file:
	// move existing regular file to backup first, then move temp file into place.
	backup := dstRemote + ".xinshell.bak." + uuid.NewString()[:6]
	if err := c.Rename(dstRemote, backup); err != nil {
		return err
	}
	if renErr := c.Rename(tmpRemote, dstRemote); renErr != nil {
		if rbErr := c.Rename(backup, dstRemote); rbErr != nil {
			return fmt.Errorf("替换目标失败 (%v)，且恢复原文件失败 (%v)；原文件已保留在备份路径 %s", renErr, rbErr, backup)
		}
		return renErr
	}
	_ = c.Remove(backup)
	return nil
}

// Mkdir creates a remote directory.
func (s *Service) Mkdir(sessionID, remotePath string) error {
	c, err := s.getClient(sessionID)
	if err != nil {
		return err
	}
	return c.MkdirAll(path.Clean(remotePath))
}

// CreateEmptyFile creates a new empty remote file (failing if it already exists).
func (s *Service) CreateEmptyFile(sessionID, remotePath string) error {
	c, err := s.getClient(sessionID)
	if err != nil {
		return err
	}
	clean := path.Clean(remotePath)
	f, err := c.OpenFile(clean, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return fmt.Errorf("新建远程文件失败: %w", err)
	}
	return f.Close()
}

// Rename moves or renames a remote file or directory.
func (s *Service) Rename(sessionID, oldPath, newPath string) error {
	c, err := s.getClient(sessionID)
	if err != nil {
		return err
	}
	return c.Rename(path.Clean(oldPath), path.Clean(newPath))
}

// Chmod updates POSIX permissions using an octal string like "0755" or "644".
func (s *Service) Chmod(sessionID, remotePath, permOct string) error {
	c, err := s.getClient(sessionID)
	if err != nil {
		return err
	}
	v, err := strconv.ParseUint(strings.TrimSpace(permOct), 8, 32)
	if err != nil || v > 0o777 {
		return fmt.Errorf("无效权限值 %q（请输入 0000~0777，示例: 0755 或 0644）", permOct)
	}
	return c.Chmod(path.Clean(remotePath), os.FileMode(v))
}

// Remove deletes a remote non-directory file or symlink (never escalating to recursive directory deletion).
func (s *Service) Remove(sessionID, remotePath string) error {
	return s.RemoveChecked(sessionID, remotePath, false)
}

// RemoveChecked deletes a remote target only if its actual Lstat type matches expectDir.
// Passing expectDir=false guarantees a file confirmation can NEVER escalate into recursive directory deletion.
func (s *Service) RemoveChecked(sessionID, remotePath string, expectDir bool) error {
	clean := path.Clean(remotePath)
	if clean == "/" || clean == "." || clean == ".." || clean == "" || !strings.HasPrefix(clean, "/") {
		return errors.New("安全拦截：禁止删除根目录或相对路径")
	}
	c, err := s.getClient(sessionID)
	if err != nil {
		return err
	}
	return removeWithClient(c, clean, expectDir)
}

func removeWithClient(c *pkgsftp.Client, clean string, expectDir bool) error {
	if realPath, rErr := c.RealPath(clean); rErr == nil {
		if path.Clean(realPath) == "/" {
			return errors.New("安全拦截：目标解析为服务器根目录，已拒绝删除")
		}
	}
	info, err := c.Lstat(clean)
	if err != nil {
		return err
	}
	// Never follow symlinks during deletion: symlinks are always treated as non-directory links.
	isRealDir := info.Mode()&os.ModeSymlink == 0 && info.IsDir()
	if isRealDir && !expectDir {
		return fmt.Errorf("TYPE_MISMATCH_DIR: 目标 %s 当前是目录，已拒绝按普通文件删除，请重新确认是否递归删除整个目录", clean)
	}
	if !isRealDir && expectDir {
		return fmt.Errorf("TYPE_MISMATCH_FILE: 目标 %s 当前已不是目录，请刷新确认后再操作", clean)
	}
	if !isRealDir {
		return c.Remove(clean)
	}
	return removeRecursive(c, clean)
}

func removeRecursive(c *pkgsftp.Client, dir string) error {
	entries, err := c.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		child := path.Join(dir, entry.Name())
		// Re-lstat each child to avoid symlink traversal races
		linfo, lErr := c.Lstat(child)
		if lErr != nil {
			return lErr
		}
		if linfo.Mode()&os.ModeSymlink == 0 && linfo.IsDir() {
			if err := removeRecursive(c, child); err != nil {
				return err
			}
		} else {
			if err := c.Remove(child); err != nil {
				return err
			}
		}
	}
	return c.RemoveDirectory(dir)
}

// CancelTransfer cancels an ongoing upload or download task.
func (s *Service) CancelTransfer(taskID string) {
	s.mu.Lock()
	tr, ok := s.transfers[taskID]
	s.mu.Unlock()
	if ok && tr.cancel != nil {
		tr.cancel()
	}
}

// UploadFile streams a local file via a task-unique exclusive temp file, preserving existing remote permissions.
func (s *Service) UploadFile(sessionID, localPath, remoteDir string) (string, error) {
	c, err := s.getClient(sessionID)
	if err != nil {
		return "", err
	}
	stat, err := os.Stat(localPath)
	if err != nil {
		return "", err
	}
	if stat.IsDir() {
		return "", errors.New("暂不支持直接上传整个文件夹，请先打包或选择文件")
	}

	taskID := uuid.NewString()
	fileName := filepath.Base(localPath)
	cleanDir := path.Clean(remoteDir)
	remotePath := path.Join(cleanDir, fileName)
	tmpRemote := path.Join(cleanDir, fmt.Sprintf(".%s.xinshell.%s.part", fileName, taskID[:8]))
	ctx, cancel := context.WithCancel(context.Background())

	s.mu.Lock()
	s.transfers[taskID] = activeTransfer{sessionID: sessionID, cancel: cancel}
	s.mu.Unlock()

	go func() {
		defer func() {
			cancel()
			s.mu.Lock()
			delete(s.transfers, taskID)
			s.mu.Unlock()
		}()

		prog := model.TransferProgress{
			TaskID:     taskID,
			SessionID:  sessionID,
			Direction:  "upload",
			FileName:   fileName,
			RemotePath: remotePath,
			LocalPath:  localPath,
			Total:      stat.Size(),
			Status:     "running",
		}
		s.emitProgress(prog)

		origInfo, hasOrig, valErr := validateRegularTarget(c, remotePath, "覆盖上传")
		if valErr != nil {
			prog.Status = "error"
			prog.Error = valErr.Error()
			s.emitProgress(prog)
			return
		}
		var origPerm os.FileMode
		if hasOrig {
			origPerm = origInfo.Mode().Perm()
		}

		src, openErr := os.Open(localPath)
		if openErr != nil {
			prog.Status = "error"
			prog.Error = openErr.Error()
			s.emitProgress(prog)
			return
		}
		defer src.Close()

		dst, createErr := c.OpenFile(tmpRemote, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
		if createErr != nil {
			prog.Status = "error"
			prog.Error = createErr.Error()
			s.emitProgress(prog)
			return
		}
		// Tighten temp file permissions before streaming payload so restricted targets are never exposed mid-upload.
		if permErr := enforceSafeTempPerms(c, tmpRemote, hasOrig, origPerm); permErr != nil {
			_ = dst.Close()
			_ = c.Remove(tmpRemote)
			prog.Status = "error"
			prog.Error = permErr.Error()
			s.emitProgress(prog)
			return
		}

		stopWatch := make(chan struct{})
		go func() {
			select {
			case <-ctx.Done():
				_ = dst.Close()
				_ = src.Close()
			case <-stopWatch:
			}
		}()

		ok := s.copyWithProgress(ctx, dst, src, &prog)
		close(stopWatch)
		closeErr := dst.Close()

		if !ok || ctx.Err() != nil {
			_ = c.Remove(tmpRemote)
			if ok && ctx.Err() != nil {
				prog.Status = "cancelled"
				prog.Error = "已取消传输"
				s.emitProgress(prog)
			}
			return
		}
		if closeErr != nil {
			_ = c.Remove(tmpRemote)
			prog.Status = "error"
			prog.Error = closeErr.Error()
			s.emitProgress(prog)
			return
		}
		if hasOrig {
			if chmodErr := c.Chmod(tmpRemote, origPerm); chmodErr != nil {
				_ = c.Remove(tmpRemote)
				prog.Status = "error"
				prog.Error = fmt.Errorf("恢复原文件权限 (%04o) 失败，已中止覆盖以保留原文件: %w", origPerm, chmodErr).Error()
				s.emitProgress(prog)
				return
			}
		}
		if renErr := commitRemoteReplace(c, tmpRemote, remotePath); renErr != nil {
			_ = c.Remove(tmpRemote)
			prog.Status = "error"
			prog.Error = renErr.Error()
			s.emitProgress(prog)
			return
		}
		prog.Percent = 100
		prog.Status = "done"
		s.emitProgress(prog)
	}()

	return taskID, nil
}

// DownloadFile streams a remote regular file into an exclusive local temp file and commits via ReplaceFileAtomic.
func (s *Service) DownloadFile(sessionID, remotePath, localPath string) (string, error) {
	c, err := s.getClient(sessionID)
	if err != nil {
		return "", err
	}
	cleanRemote := path.Clean(remotePath)
	stat, err := c.Stat(cleanRemote)
	if err != nil {
		return "", err
	}
	if stat.IsDir() {
		return "", errors.New("暂不支持直接下载整个文件夹，请选择单个文件")
	}
	if !stat.Mode().IsRegular() {
		return "", errors.New("目标不是普通文件，无法下载")
	}

	taskID := uuid.NewString()
	fileName := path.Base(cleanRemote)
	tmpLocal := fmt.Sprintf("%s.xinshell.%s.part", localPath, taskID[:8])
	ctx, cancel := context.WithCancel(context.Background())

	s.mu.Lock()
	s.transfers[taskID] = activeTransfer{sessionID: sessionID, cancel: cancel}
	s.mu.Unlock()

	go func() {
		defer func() {
			cancel()
			s.mu.Lock()
			delete(s.transfers, taskID)
			s.mu.Unlock()
		}()

		prog := model.TransferProgress{
			TaskID:     taskID,
			SessionID:  sessionID,
			Direction:  "download",
			FileName:   fileName,
			RemotePath: cleanRemote,
			LocalPath:  localPath,
			Total:      stat.Size(),
			Status:     "running",
		}
		s.emitProgress(prog)

		src, openErr := c.Open(cleanRemote)
		if openErr != nil {
			prog.Status = "error"
			prog.Error = openErr.Error()
			s.emitProgress(prog)
			return
		}
		defer src.Close()

		dst, createErr := os.OpenFile(tmpLocal, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if createErr != nil {
			prog.Status = "error"
			prog.Error = createErr.Error()
			s.emitProgress(prog)
			return
		}

		stopWatch := make(chan struct{})
		go func() {
			select {
			case <-ctx.Done():
				_ = dst.Close()
				_ = src.Close()
			case <-stopWatch:
			}
		}()

		ok := s.copyWithProgress(ctx, dst, src, &prog)
		close(stopWatch)
		closeErr := dst.Close()

		if !ok || ctx.Err() != nil {
			_ = os.Remove(tmpLocal)
			if ok && ctx.Err() != nil {
				prog.Status = "cancelled"
				prog.Error = "已取消传输"
				s.emitProgress(prog)
			}
			return
		}
		if closeErr != nil {
			_ = os.Remove(tmpLocal)
			prog.Status = "error"
			prog.Error = closeErr.Error()
			s.emitProgress(prog)
			return
		}
		if renErr := crypto.ReplaceFileAtomic(tmpLocal, localPath); renErr != nil {
			prog.Status = "error"
			prog.Error = fmt.Sprintf("替换目标文件失败（已保留临时副本 %s）: %v", tmpLocal, renErr)
			s.emitProgress(prog)
			return
		}
		prog.Percent = 100
		prog.Status = "done"
		s.emitProgress(prog)
	}()

	return taskID, nil
}

func (s *Service) copyWithProgress(ctx context.Context, dst io.Writer, src io.Reader, prog *model.TransferProgress) bool {
	buf := make([]byte, 32*1024)
	lastEmit := time.Now()

	for {
		select {
		case <-ctx.Done():
			prog.Status = "cancelled"
			prog.Error = "已取消传输"
			s.emitProgress(*prog)
			return false
		default:
		}

		n, rErr := src.Read(buf)
		if n > 0 {
			wn, wErr := dst.Write(buf[:n])
			if wErr == nil && wn != n {
				wErr = io.ErrShortWrite
			}
			prog.Transferred += int64(wn)
			if prog.Total > 0 {
				pct := float64(prog.Transferred) * 100 / float64(prog.Total)
				if pct > 100 {
					pct = 100
				}
				prog.Percent = pct
			}
			if wErr != nil {
				if ctx.Err() != nil {
					prog.Status = "cancelled"
					prog.Error = "已取消传输"
				} else {
					prog.Status = "error"
					prog.Error = wErr.Error()
				}
				s.emitProgress(*prog)
				return false
			}
			if time.Since(lastEmit) >= 120*time.Millisecond {
				s.emitProgress(*prog)
				lastEmit = time.Now()
			}
		}
		if rErr != nil {
			if errors.Is(rErr, io.EOF) {
				return true
			}
			if ctx.Err() != nil {
				prog.Status = "cancelled"
				prog.Error = "已取消传输"
			} else {
				prog.Status = "error"
				prog.Error = rErr.Error()
			}
			s.emitProgress(*prog)
			return false
		}
	}
}

func (s *Service) emitProgress(p model.TransferProgress) {
	if s.emit != nil {
		s.emit("sftp:progress", p)
	}
}
