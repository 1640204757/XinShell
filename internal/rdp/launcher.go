package rdp

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"XinShell/internal/session"
	"XinShell/internal/store"
)

// Launch opens a Windows native mstsc.exe session.
// Stored credentials (when RememberPassword is enabled) are registered with Windows Credential Manager;
// temporary/unsaved logins delegate directly to mstsc.exe's native prompt so existing TERMSRV/*
// entries belonging to other accounts or concurrent sessions are never overwritten or deleted.
func Launch(ctx context.Context, secrets *store.HostSecrets, tempPassword string, st *store.Store, broker *session.AuthBroker) error {
	_ = ctx
	_ = st
	_ = broker

	if runtime.GOOS != "windows" {
		return errors.New("原生 RDP 启动仅支持 Windows 系统")
	}
	host := secrets.Host
	if host.Host == "" {
		return errors.New("RDP 主机地址不能为空")
	}
	if strings.ContainsAny(host.Host, "\r\n") || strings.ContainsAny(host.Username, "\r\n") {
		return errors.New("RDP 主机地址或用户名包含非法换行字符")
	}
	port := host.Port
	if port == 0 {
		port = 3389
	}

	// Only write a persistent Windows credential when the user explicitly opted to remember the password.
	// Never overwrite or timer-delete TERMSRV/<host> for temporary logins.
	useStoredCred := false
	if host.RememberPassword && host.Username != "" {
		pwd := tempPassword
		if pwd == "" {
			pwd = secrets.Password
		}
		if pwd != "" {
			target := fmt.Sprintf("TERMSRV/%s", host.Host)
			if err := writeWindowsCredential(target, host.Username, pwd, true); err == nil {
				useStoredCred = true
			}
		}
	}

	screenMode := 1
	if host.RDPFullScreen {
		screenMode = 2
	}
	width := host.RDPWidth
	height := host.RDPHeight
	if width <= 0 {
		width = 1440
	}
	if height <= 0 {
		height = 900
	}
	promptFlag := 1
	if useStoredCred {
		promptFlag = 0
	}

	rdpContent := fmt.Sprintf(
		"full address:s:%s:%d\r\nusername:s:%s\r\nscreen mode id:i:%d\r\ndesktopwidth:i:%d\r\ndesktopheight:i:%d\r\nredirectclipboard:i:1\r\nprompt for credentials:i:%d\r\n",
		host.Host, port, host.Username, screenMode, width, height, promptFlag,
	)

	tmpFile := filepath.Join(os.TempDir(), fmt.Sprintf("xinshell-%d.rdp", time.Now().UnixNano()))
	if err := os.WriteFile(tmpFile, []byte(rdpContent), 0o600); err != nil {
		return fmt.Errorf("创建临时 RDP 配置失败: %w", err)
	}

	cmd := exec.Command("mstsc.exe", tmpFile)
	if err := cmd.Start(); err != nil {
		_ = os.Remove(tmpFile)
		return fmt.Errorf("启动 mstsc 失败: %w", err)
	}

	go func() {
		time.Sleep(15 * time.Second)
		_ = os.Remove(tmpFile)
	}()

	return nil
}
