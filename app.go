package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"XinShell/internal/mcp"
	"XinShell/internal/model"
	"XinShell/internal/monitor"
	"XinShell/internal/rdp"
	"XinShell/internal/session"
	"XinShell/internal/sftp"
	"XinShell/internal/store"
	"XinShell/internal/tunnel"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App is the single Wails binding facade exposed to the frontend.
type App struct {
	ctx     context.Context
	store   *store.Store
	broker  *session.AuthBroker
	manager *session.Manager
	sftp    *sftp.Service
	monitor *monitor.Service
	tunnel  *tunnel.Service
	mcpSrv  *mcp.Server
}

// NewApp initializes all modular backend services.
func NewApp() (*App, error) {
	st, err := store.New()
	if err != nil {
		return nil, err
	}
	a := &App{
		store: st,
	}
	emit := func(event string, data ...interface{}) {
		if a.ctx != nil {
			runtime.EventsEmit(a.ctx, event, data...)
		}
	}
	a.broker = session.NewAuthBroker(emit)
	a.manager = session.NewManager(st, a.broker, emit)
	a.sftp = sftp.NewService(a.manager, emit)
	a.monitor = monitor.NewService(a.manager)
	a.tunnel = tunnel.NewService(a.manager)
	a.mcpSrv = mcp.NewServer(st, a.manager, a.sftp, a.monitor)

	a.manager.SetOnRemove(func(sessionID string) {
		a.sftp.Cleanup(sessionID)
		a.monitor.Cleanup(sessionID)
		a.tunnel.Cleanup(sessionID)
	})
	return a, nil
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	cfg := a.store.GetSettings().MCP
	a.mcpSrv.InitConfig(cfg)
	if cfg.Enabled {
		_ = a.mcpSrv.ApplyConfig(cfg)
	}
}

func (a *App) shutdown(ctx context.Context) {
	a.mcpSrv.Stop()
	a.manager.CloseAll()
}

// backgroundHandler serves user-chosen local background images under /local-bg/<filename>.
func (a *App) backgroundHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		const prefix = "/local-bg/"
		if !strings.HasPrefix(r.URL.Path, prefix) {
			http.NotFound(w, r)
			return
		}
		name := filepath.Base(strings.TrimPrefix(r.URL.Path, prefix))
		if name == "" || name == "." || name == ".." {
			http.NotFound(w, r)
			return
		}
		fullPath := filepath.Join(a.store.BackgroundDir(), name)
		if _, err := os.Stat(fullPath); err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=3600")
		http.ServeFile(w, r, fullPath)
	})
}

// ==================== Host Management ====================

func (a *App) ListHosts() []model.HostConfig {
	return a.store.ListHosts()
}

func (a *App) SaveHost(host model.HostConfig) (model.HostConfig, error) {
	return a.store.SaveHost(host)
}

func (a *App) DeleteHost(id string) error {
	return a.store.DeleteHost(id)
}

func (a *App) ToggleHostFavorite(id string) (model.HostConfig, error) {
	return a.store.ToggleFavorite(id)
}

func (a *App) ExportHostsToFile() (string, error) {
	dst, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "导出主机配置（已脱敏，不含密码与私钥）",
		DefaultFilename: "xinshell-hosts.json",
		Filters:         []runtime.FileFilter{{DisplayName: "JSON (*.json)", Pattern: "*.json"}},
	})
	if err != nil || dst == "" {
		return "", err
	}
	raw, err := a.store.ExportHostsJSON()
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(dst, []byte(raw), 0o600); err != nil {
		return "", err
	}
	return dst, nil
}

func (a *App) ImportHostsFromFile() (int, error) {
	src, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title:   "导入主机配置 JSON",
		Filters: []runtime.FileFilter{{DisplayName: "JSON (*.json)", Pattern: "*.json"}},
	})
	if err != nil || src == "" {
		return 0, err
	}
	raw, err := os.ReadFile(src)
	if err != nil {
		return 0, err
	}
	return a.store.ImportHostsJSON(string(raw))
}

func (a *App) ListKnownHosts() []model.KnownHost {
	return a.store.ListKnownHosts()
}

func (a *App) RemoveKnownHost(hostPort string) error {
	return a.store.RemoveKnownHost(hostPort)
}

func (a *App) ListSerialPorts() ([]string, error) {
	return session.ListSerialPorts()
}

func (a *App) PickPrivateKeyFile() (string, error) {
	return runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择 OpenSSH / PEM 私钥文件",
		Filters: []runtime.FileFilter{
			{DisplayName: "OpenSSH / PEM 私钥 (*.pem, *.key, id_*)", Pattern: "*.pem;*.key;id_*;*"},
		},
	})
}

func (a *App) TestHostConnection(host model.HostConfig) error {
	return a.manager.TestHost(a.ctx, host)
}

// ==================== Sessions & Auth ====================

func (a *App) ConnectSession(req model.ConnectRequest) (model.SessionInfo, error) {
	info, err := a.manager.Connect(a.ctx, req)
	if err == nil && req.HostID != "" {
		a.store.TouchHostConnected(req.HostID, "")
	}
	return info, err
}

func (a *App) AttachSession(sessionID string) string {
	return a.manager.Attach(sessionID)
}

func (a *App) LaunchRDP(hostID, tempPassword string) error {
	secrets, err := a.store.GetHostSecrets(hostID)
	if err != nil {
		return err
	}
	if secrets.Host.Protocol != model.ProtocolRDP {
		return errors.New("该主机不是 RDP 协议配置")
	}
	return rdp.Launch(a.ctx, secrets, tempPassword, a.store, a.broker)
}

func (a *App) WriteTerminal(sessionID, dataB64 string) error {
	raw, err := base64.StdEncoding.DecodeString(dataB64)
	if err != nil {
		return err
	}
	return a.manager.Write(sessionID, raw)
}

func (a *App) SendTerminalText(sessionID, text string) error {
	return a.manager.Write(sessionID, []byte(text))
}

func (a *App) ResizeTerminal(sessionID string, cols, rows int) error {
	return a.manager.Resize(sessionID, cols, rows)
}

func (a *App) CloseSession(sessionID string) error {
	return a.manager.Close(sessionID)
}

func (a *App) ListSessions() []model.SessionInfo {
	return a.manager.ListSessions()
}

func (a *App) RespondAuthChallenge(resp model.AuthChallengeResponse) bool {
	return a.broker.Respond(resp)
}

// ==================== SSH Port Forwarding Tunnels ====================

func (a *App) ListTunnels(sessionID string) []model.TunnelRule {
	return a.tunnel.List(sessionID)
}

func (a *App) StartTunnel(sessionID, name, direction, localAddr, remoteAddr string) (model.TunnelRule, error) {
	return a.tunnel.Start(sessionID, name, direction, localAddr, remoteAddr)
}

func (a *App) StopTunnel(id string) {
	a.tunnel.Stop(id)
}

// ==================== SFTP ====================

func (a *App) SFTPListDir(sessionID, remotePath string) (model.DirListing, error) {
	return a.sftp.ListDir(sessionID, remotePath)
}

func (a *App) SFTPReadTextFile(sessionID, remotePath string) (string, error) {
	return a.sftp.ReadTextFile(sessionID, remotePath)
}

func (a *App) SFTPReadTextFileWithVersion(sessionID, remotePath string) (model.TextFilePayload, error) {
	return a.sftp.ReadTextFileWithVersion(sessionID, remotePath)
}

func (a *App) SFTPWriteTextFile(sessionID, remotePath, content string) error {
	return a.sftp.WriteTextFile(sessionID, remotePath, content)
}

func (a *App) SFTPWriteTextFileChecked(sessionID, remotePath, content, expectedSHA256 string, forceOverwrite bool) error {
	return a.sftp.WriteTextFileChecked(sessionID, remotePath, content, expectedSHA256, forceOverwrite)
}

func (a *App) SFTPMkdir(sessionID, remotePath string) error {
	return a.sftp.Mkdir(sessionID, remotePath)
}

func (a *App) SFTPCreateFile(sessionID, remotePath string) error {
	return a.sftp.CreateEmptyFile(sessionID, remotePath)
}

func (a *App) SFTPRename(sessionID, oldPath, newPath string) error {
	return a.sftp.Rename(sessionID, oldPath, newPath)
}

func (a *App) SFTPChmod(sessionID, remotePath, permOct string) error {
	return a.sftp.Chmod(sessionID, remotePath, permOct)
}

func (a *App) SFTPRemove(sessionID, remotePath string) error {
	return a.sftp.Remove(sessionID, remotePath)
}

func (a *App) SFTPRemoveChecked(sessionID, remotePath string, expectDir bool) error {
	return a.sftp.RemoveChecked(sessionID, remotePath, expectDir)
}

func (a *App) SFTPCancelTransfer(taskID string) {
	a.sftp.CancelTransfer(taskID)
}

func (a *App) SFTPPickAndUpload(sessionID, remoteDir string) ([]string, error) {
	files, err := runtime.OpenMultipleFilesDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择要上传到服务器的文件",
	})
	if err != nil || len(files) == 0 {
		return []string{}, err
	}
	taskIDs := make([]string, 0, len(files))
	var firstErr error
	for _, localPath := range files {
		tid, uErr := a.sftp.UploadFile(sessionID, localPath, remoteDir)
		if uErr != nil {
			if firstErr == nil {
				firstErr = uErr
			}
			continue
		}
		taskIDs = append(taskIDs, tid)
	}
	return taskIDs, firstErr
}

func sanitizeWindowsFileName(name string) string {
	replacer := strings.NewReplacer("<", "_", ">", "_", ":", "_", "\"", "_", "/", "_", "\\", "_", "|", "_", "?", "_", "*", "_")
	clean := strings.TrimSpace(replacer.Replace(name))
	if clean == "" || clean == "." || clean == ".." {
		return "download.bin"
	}
	return clean
}

func (a *App) SFTPPickAndDownload(sessionID, remotePath string) (string, error) {
	baseName := sanitizeWindowsFileName(path.Base(remotePath))
	localPath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "保存远程文件到本地",
		DefaultFilename: baseName,
	})
	if err != nil || localPath == "" {
		return "", err
	}
	return a.sftp.DownloadFile(sessionID, remotePath, localPath)
}

// ==================== Monitor ====================

func detectOSHint(osName string) string {
	low := strings.ToLower(osName)
	switch {
	case strings.Contains(low, "debian"):
		return "debian"
	case strings.Contains(low, "ubuntu"):
		return "ubuntu"
	case strings.Contains(low, "centos"):
		return "centos"
	case strings.Contains(low, "rocky"):
		return "rocky"
	case strings.Contains(low, "alpine"):
		return "alpine"
	case strings.Contains(low, "windows"):
		return "windows"
	case low != "":
		return "linux"
	default:
		return ""
	}
}

func (a *App) CollectMetrics(sessionID string) (model.ServerMetrics, error) {
	m, err := a.monitor.Collect(sessionID)
	if err == nil && m.OS != "" {
		if hint := detectOSHint(m.OS); hint != "" {
			for _, s := range a.manager.ListSessions() {
				if s.SessionID == sessionID && s.HostID != "" {
					a.store.UpdateHostOSHint(s.HostID, hint)
					break
				}
			}
		}
	}
	return m, err
}

// ==================== Quick Commands ====================

func (a *App) ListQuickCommands() []model.QuickCommand {
	return a.store.ListQuickCommands()
}

func (a *App) SaveQuickCommand(qc model.QuickCommand) (model.QuickCommand, error) {
	return a.store.SaveQuickCommand(qc)
}

func (a *App) DeleteQuickCommand(id string) error {
	return a.store.DeleteQuickCommand(id)
}

// ==================== Settings, Background & MCP ====================

func (a *App) GetSettings() model.AppSettings {
	return a.store.GetSettings()
}

func (a *App) SaveAppearance(appearance model.AppearanceSettings) (model.AppearanceSettings, error) {
	return a.store.SaveAppearance(appearance)
}

func (a *App) PickBackgroundImage() (model.AppearanceSettings, error) {
	srcPath, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择 XinShell 自定义背景图片",
		Filters: []runtime.FileFilter{
			{DisplayName: "图片文件 (*.png, *.jpg, *.webp, *.gif)", Pattern: "*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp"},
		},
	})
	if err != nil || srcPath == "" {
		return a.store.GetSettings().Appearance, err
	}
	if _, err := a.store.ImportBackgroundImage(srcPath); err != nil {
		return model.AppearanceSettings{}, err
	}
	return a.store.GetSettings().Appearance, nil
}

func (a *App) ClearBackgroundImage() (model.AppearanceSettings, error) {
	if err := a.store.ClearBackgroundImage(); err != nil {
		return model.AppearanceSettings{}, err
	}
	return a.store.GetSettings().Appearance, nil
}

func (a *App) SaveMCPSettings(cfg model.MCPSettings) (model.MCPStatus, error) {
	saved, err := a.store.SaveMCPSettings(cfg)
	if err != nil {
		return model.MCPStatus{}, err
	}
	if err := a.mcpSrv.ApplyConfig(saved); err != nil {
		saved.Enabled = false
		_, _ = a.store.SaveMCPSettings(saved)
		return a.mcpSrv.Status(), err
	}
	return a.mcpSrv.Status(), nil
}

func (a *App) GetMCPStatus() model.MCPStatus {
	return a.mcpSrv.Status()
}

func (a *App) GetConfigDir() string {
	return a.store.BaseDir()
}

func (a *App) GetAppInfo() string {
	return fmt.Sprintf("XinShell v1.0.0 (%s)", a.store.BaseDir())
}

// Native Windows clipboard helpers (zero WebView2 permission delay).
func (a *App) ClipboardGetText() (string, error) {
	return runtime.ClipboardGetText(a.ctx)
}

func (a *App) ClipboardSetText(text string) error {
	return runtime.ClipboardSetText(a.ctx, text)
}

// EventSchemas is a no-op binding that ensures Wails generates TS models for event-only payloads.
func (a *App) EventSchemas(_ model.AuthChallenge, _ model.TransferProgress) {}
