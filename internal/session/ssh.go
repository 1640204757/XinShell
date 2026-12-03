package session

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"time"

	"XinShell/internal/model"
	"XinShell/internal/store"

	"golang.org/x/crypto/ssh"
)

const maxPreAttachBacklog = 128 * 1024 // 128 KB

// SSHSession manages a multiplexed SSH connection (with optional bastion jump host) and its interactive PTY shell.
type SSHSession struct {
	info        model.SessionInfo
	client      *ssh.Client
	jumpClients []*ssh.Client
	sshSess     *ssh.Session
	stdin       io.WriteCloser
	emit        Emitter
	onClosed    func(id string)
	closeOnce   sync.Once
	stopCh      chan struct{}
	writeMu     sync.Mutex

	attachMu sync.Mutex
	attached bool
	backlog  bytes.Buffer
}

func dialSSHClient(
	ctx context.Context,
	sessionID string,
	secrets *store.HostSecrets,
	req model.ConnectRequest,
	st *store.Store,
	broker *AuthBroker,
	visited map[string]bool,
	allowPasswordRetry bool,
	persistSecret bool,
) (*ssh.Client, []*ssh.Client, error) {
	host := secrets.Host
	if host.Host == "" {
		return nil, nil, errors.New("主机地址不能为空")
	}
	if host.ID != "" {
		if visited[host.ID] {
			return nil, nil, errors.New("检测到跳板机循环配置，请检查跳板机设置")
		}
		visited[host.ID] = true
	}

	port := host.Port
	if port == 0 {
		port = 22
	}
	user := host.Username
	if user == "" {
		user = "root"
	}
	addr := net.JoinHostPort(host.Host, fmt.Sprintf("%d", port))

	var jumpClients []*ssh.Client
	var rawConn net.Conn

	if host.JumpHostID != "" {
		jumpSecrets, jErr := st.GetHostSecrets(host.JumpHostID)
		if jErr != nil {
			return nil, nil, fmt.Errorf("未找到配置的跳板机: %w", jErr)
		}
		jc, nestedJumps, dErr := dialSSHClient(ctx, sessionID, jumpSecrets, model.ConnectRequest{HostID: host.JumpHostID}, st, broker, visited, allowPasswordRetry, persistSecret)
		if dErr != nil {
			return nil, nil, fmt.Errorf("连接跳板机 [%s] 失败: %w", jumpSecrets.Host.Name, dErr)
		}
		jumpClients = append(nestedJumps, jc)

		type dialResult struct {
			conn net.Conn
			err  error
		}
		dialCh := make(chan dialResult, 1)
		go func() {
			c, dErr := jc.Dial("tcp", addr)
			dialCh <- dialResult{conn: c, err: dErr}
		}()

		timer := time.NewTimer(15 * time.Second)
		defer timer.Stop()

		var dialErr error
		select {
		case res := <-dialCh:
			rawConn = res.conn
			dialErr = res.err
		case <-timer.C:
			dialErr = fmt.Errorf("经跳板机连接 %s 超时", addr)
			// Closing jump clients unblocks any stuck jc.Dial and avoids leaking late conns.
			closeJumpClients(jumpClients)
			jumpClients = nil
			go func() {
				if res := <-dialCh; res.conn != nil {
					_ = res.conn.Close()
				}
			}()
		case <-ctx.Done():
			dialErr = ctx.Err()
			closeJumpClients(jumpClients)
			jumpClients = nil
			go func() {
				if res := <-dialCh; res.conn != nil {
					_ = res.conn.Close()
				}
			}()
		}
		if dialErr != nil {
			closeJumpClients(jumpClients)
			return nil, nil, fmt.Errorf("经跳板机访问目标 %s 失败: %w", addr, dialErr)
		}
	} else {
		dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
		var dialErr error
		rawConn, dialErr = dialer.DialContext(ctx, "tcp", addr)
		if dialErr != nil {
			return nil, nil, fmt.Errorf("TCP 连接失败 (%s): %w", addr, dialErr)
		}
	}

	// Pausable handshake watchdog that works for BOTH direct TCP and SSH-channeled ProxyJump conns
	// (where net.Conn.SetDeadline is unsupported and returns an error).
	const handshakeTimeout = 20 * time.Second
	var (
		wdMu       sync.Mutex
		wdTimer    *time.Timer
		wdDone     bool
		wdTimedOut bool
		wdCanceled bool
	)
	abortConn := func() {
		if rawConn != nil {
			_ = rawConn.Close()
		}
	}
	stopWatchdog := func() {
		wdMu.Lock()
		if wdTimer != nil {
			wdTimer.Stop()
			wdTimer = nil
		}
		wdMu.Unlock()
		if rawConn != nil {
			_ = rawConn.SetDeadline(time.Time{})
		}
	}
	startWatchdog := func() {
		wdMu.Lock()
		if wdDone {
			wdMu.Unlock()
			return
		}
		if wdTimer != nil {
			wdTimer.Stop()
		}
		wdTimer = time.AfterFunc(handshakeTimeout, func() {
			wdMu.Lock()
			if wdDone {
				wdMu.Unlock()
				return
			}
			wdTimedOut = true
			wdMu.Unlock()
			abortConn()
		})
		wdMu.Unlock()
		if rawConn != nil {
			_ = rawConn.SetDeadline(time.Now().Add(handshakeTimeout))
		}
	}
	ctxStop := context.AfterFunc(ctx, func() {
		wdMu.Lock()
		if wdDone {
			wdMu.Unlock()
			return
		}
		wdCanceled = true
		wdMu.Unlock()
		abortConn()
	})
	finishWatchdog := func() {
		ctxStop()
		wdMu.Lock()
		wdDone = true
		if wdTimer != nil {
			wdTimer.Stop()
			wdTimer = nil
		}
		wdMu.Unlock()
		if rawConn != nil {
			_ = rawConn.SetDeadline(time.Time{})
		}
	}

	requestWithPausedDeadline := func(ch model.AuthChallenge) (model.AuthChallengeResponse, error) {
		stopWatchdog()
		resp, reqErr := broker.Request(ctx, ch)
		startWatchdog()
		return resp, reqErr
	}

	authMethods, tracker, err := buildAuthMethods(sessionID, secrets, req, requestWithPausedDeadline, allowPasswordRetry)
	if err != nil {
		finishWatchdog()
		_ = rawConn.Close()
		closeJumpClients(jumpClients)
		return nil, nil, err
	}

	hostKeyCallback := func(hostname string, remote net.Addr, key ssh.PublicKey) error {
		fp := ssh.FingerprintSHA256(key)
		keyType := key.Type()
		known, exists := st.GetKnownHost(addr)
		if exists && known.Fingerprint == fp {
			return nil
		}

		title := "首次连接主机指纹确认"
		instruction := "请确认该服务器的主机公钥指纹是否可信，信任后将自动保存到本地 known_hosts。"
		isChanged := false
		prevFP := ""
		if exists {
			isChanged = true
			prevFP = known.Fingerprint
			title = "警告：服务器主机指纹已变更"
			instruction = "该主机公钥指纹与上次记录不一致！可能是服务器重装了系统，也存在中间人攻击风险。请核实后再决定是否信任。"
		}

		resp, reqErr := requestWithPausedDeadline(model.AuthChallenge{
			SessionID:   sessionID,
			HostID:      host.ID,
			HostName:    host.Name,
			Kind:        "host-key",
			Title:       title,
			Instruction: instruction,
			HostKey: &model.HostKeyPrompt{
				HostPort:            addr,
				KeyType:             keyType,
				Fingerprint:         fp,
				PreviousFingerprint: prevFP,
				IsChanged:           isChanged,
			},
		})
		if reqErr != nil {
			return reqErr
		}
		if !resp.Approved {
			return errors.New("用户拒绝信任该主机指纹，连接已取消")
		}
		return st.TrustKnownHost(addr, keyType, fp)
	}

	cfg := &ssh.ClientConfig{
		User:            user,
		Auth:            authMethods,
		HostKeyCallback: hostKeyCallback,
		Timeout:         handshakeTimeout,
	}

	startWatchdog()
	c, chans, reqs, err := ssh.NewClientConn(rawConn, addr, cfg)
	finishWatchdog()
	if err != nil {
		_ = rawConn.Close()
		closeJumpClients(jumpClients)
		wdMu.Lock()
		timedOut := wdTimedOut
		canceled := wdCanceled
		wdMu.Unlock()
		if canceled {
			return nil, nil, fmt.Errorf("SSH 握手已取消: %w", ctx.Err())
		}
		if timedOut {
			return nil, nil, fmt.Errorf("SSH 握手超时 (%s)", addr)
		}
		return nil, nil, formatSSHError(err, host)
	}

	client := ssh.NewClient(c, chans, reqs)

	// Persist newly entered password/passphrase only for live connections (never during unsaved TestHost).
	if persistSecret && host.ID != "" && tracker != nil {
		tracker.mu.Lock()
		rem, kind, sec := tracker.remember, tracker.kind, tracker.secret
		tracker.mu.Unlock()
		if rem && sec != "" {
			_ = st.UpdateHostSecret(host.ID, kind, sec)
		}
	}

	return client, jumpClients, nil
}

func formatSSHError(err error, host model.HostConfig) error {
	raw := err.Error()
	if strings.Contains(raw, "unable to authenticate") {
		if host.AuthType == model.AuthPrivateKey {
			return fmt.Errorf("SSH 私钥认证被拒绝：请检查用户名 (%s) 及私钥是否与服务器 ~/.ssh/authorized_keys 匹配 (%v)", host.Username, err)
		}
		return fmt.Errorf("SSH 登录认证被拒绝：请核对用户名 (%s) 与密码，或确认服务器是否禁用了密码登录（仅允许 SSH 私钥登录）。原始信息: %v", host.Username, err)
	}
	return fmt.Errorf("SSH 认证或握手失败: %w", err)
}

func closeJumpClients(list []*ssh.Client) {
	for i := len(list) - 1; i >= 0; i-- {
		if list[i] != nil {
			_ = list[i].Close()
		}
	}
}

func dialSSH(
	ctx context.Context,
	sessionID string,
	secrets *store.HostSecrets,
	req model.ConnectRequest,
	st *store.Store,
	broker *AuthBroker,
	emit Emitter,
	onClosed func(id string),
) (*SSHSession, error) {
	client, jumpClients, err := dialSSHClient(ctx, sessionID, secrets, req, st, broker, map[string]bool{}, true, true)
	if err != nil {
		return nil, err
	}

	sshSess, err := client.NewSession()
	if err != nil {
		_ = client.Close()
		closeJumpClients(jumpClients)
		return nil, fmt.Errorf("创建 SSH 会话失败: %w", err)
	}

	cols := req.Cols
	rows := req.Rows
	if cols <= 0 {
		cols = 100
	}
	if rows <= 0 {
		rows = 30
	}

	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}
	if err := sshSess.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		closeJumpClients(jumpClients)
		return nil, fmt.Errorf("请求 PTY 终端失败: %w", err)
	}

	stdin, err := sshSess.StdinPipe()
	if err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		closeJumpClients(jumpClients)
		return nil, err
	}
	stdout, err := sshSess.StdoutPipe()
	if err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		closeJumpClients(jumpClients)
		return nil, err
	}
	stderr, err := sshSess.StderrPipe()
	if err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		closeJumpClients(jumpClients)
		return nil, err
	}

	if err := sshSess.Shell(); err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		closeJumpClients(jumpClients)
		return nil, fmt.Errorf("启动远程 Shell 失败: %w", err)
	}

	host := secrets.Host
	port := host.Port
	if port == 0 {
		port = 22
	}
	user := host.Username
	if user == "" {
		user = "root"
	}

	s := &SSHSession{
		info: model.SessionInfo{
			SessionID:   sessionID,
			HostID:      host.ID,
			Title:       host.Name,
			HostLabel:   fmt.Sprintf("%s@%s:%d", user, host.Host, port),
			Protocol:    model.ProtocolSSH,
			Status:      "connected",
			ConnectedAt: time.Now().Unix(),
		},
		client:      client,
		jumpClients: jumpClients,
		sshSess:     sshSess,
		stdin:       stdin,
		emit:        emit,
		onClosed:    onClosed,
		stopCh:      make(chan struct{}),
	}

	s.startOutputLoop(stdout, stderr)
	s.startKeepAlive()
	go s.waitClose()

	return s, nil
}

// TestSSHConnection validates SSH reachability, host key, and authentication without keeping a shell open.
func TestSSHConnection(
	ctx context.Context,
	secrets *store.HostSecrets,
	st *store.Store,
	broker *AuthBroker,
) error {
	client, jumpClients, err := dialSSHClient(ctx, "test-"+secrets.Host.ID, secrets, model.ConnectRequest{
		HostID:         secrets.Host.ID,
		TempPassword:   secrets.Password,
		TempPassphrase: secrets.Passphrase,
	}, st, broker, map[string]bool{}, false, false)
	if err != nil {
		return err
	}
	_ = client.Close()
	closeJumpClients(jumpClients)
	return nil
}

type secretToRemember struct {
	mu       sync.Mutex
	kind     string
	secret   string
	remember bool
}

func (s *secretToRemember) set(kind, secret string, remember bool) {
	s.mu.Lock()
	s.kind = kind
	s.secret = secret
	s.remember = remember
	s.mu.Unlock()
}

func buildAuthMethods(
	sessionID string,
	secrets *store.HostSecrets,
	req model.ConnectRequest,
	requestChallenge func(model.AuthChallenge) (model.AuthChallengeResponse, error),
	allowPasswordRetry bool,
) ([]ssh.AuthMethod, *secretToRemember, error) {
	host := secrets.Host
	tracker := &secretToRemember{}
	var methods []ssh.AuthMethod

	// Interactive password callback with retry (attempt 1 uses saved/temp password; subsequent attempts prompt when enabled).
	makeRetryablePassword := func(initialPassword string) ssh.AuthMethod {
		if !allowPasswordRetry && initialPassword != "" {
			return ssh.Password(initialPassword)
		}
		attempt := 0
		maxTries := 3
		if !allowPasswordRetry {
			maxTries = 1
		}
		return ssh.RetryableAuthMethod(ssh.PasswordCallback(func() (string, error) {
			attempt++
			if attempt == 1 && initialPassword != "" {
				return initialPassword, nil
			}
			title := fmt.Sprintf("输入登录密码 - %s", host.Name)
			instruction := fmt.Sprintf("请输入 %s@%s 的登录密码", host.Username, host.Host)
			if attempt > 1 {
				title = fmt.Sprintf("密码认证失败，请重试 (%d/3) - %s", attempt, host.Name)
				instruction = fmt.Sprintf("服务器拒绝了上一次密码，请重新输入 %s@%s 的正确密码。", host.Username, host.Host)
			}
			resp, err := requestChallenge(model.AuthChallenge{
				SessionID:   sessionID,
				HostID:      host.ID,
				HostName:    host.Name,
				Kind:        "password",
				Title:       title,
				Instruction: instruction,
				Prompts:     []model.PromptItem{{Prompt: "密码", Echo: false}},
			})
			if err != nil {
				return "", err
			}
			if !resp.Approved || len(resp.Answers) == 0 {
				return "", errors.New("用户取消输入密码")
			}
			pwd := resp.Answers[0]
			tracker.set("password", pwd, resp.Remember)
			return pwd, nil
		}), maxTries)
	}

	kbdInteractive := func(fallbackPassword string) ssh.AuthMethod {
		usedFallback := false
		return ssh.KeyboardInteractive(func(user, instruction string, questions []string, echos []bool) ([]string, error) {
			if len(questions) == 0 {
				return []string{}, nil
			}
			if !usedFallback && fallbackPassword != "" && len(questions) == 1 && !echos[0] &&
				strings.Contains(strings.ToLower(questions[0]), "password") {
				usedFallback = true
				return []string{fallbackPassword}, nil
			}
			prompts := make([]model.PromptItem, len(questions))
			for i, q := range questions {
				prompts[i] = model.PromptItem{Prompt: q, Echo: echos[i]}
			}
			resp, err := requestChallenge(model.AuthChallenge{
				SessionID:   sessionID,
				HostID:      host.ID,
				HostName:    host.Name,
				Kind:        "keyboard-interactive",
				Title:       fmt.Sprintf("交互验证 - %s", host.Name),
				Instruction: instruction,
				Prompts:     prompts,
			})
			if err != nil {
				return nil, err
			}
			if !resp.Approved {
				return nil, errors.New("用户取消交互验证")
			}
			answers := make([]string, len(questions))
			for i := range questions {
				if i < len(resp.Answers) {
					answers[i] = resp.Answers[i]
				}
			}
			return answers, nil
		})
	}

	switch host.AuthType {
	case model.AuthPrivateKey:
		var keyBytes []byte
		if secrets.PrivateKeyContent != "" {
			keyBytes = []byte(secrets.PrivateKeyContent)
		} else if host.PrivateKeyPath != "" {
			raw, err := os.ReadFile(host.PrivateKeyPath)
			if err != nil {
				return nil, nil, fmt.Errorf("读取私钥文件失败 (%s): %w", host.PrivateKeyPath, err)
			}
			keyBytes = raw
		} else {
			return nil, nil, errors.New("未配置私钥文件或私钥内容")
		}

		passphrase := req.TempPassphrase
		if passphrase == "" {
			passphrase = secrets.Passphrase
		}

		var signer ssh.Signer
		var err error
		if passphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase(keyBytes, []byte(passphrase))
		} else {
			signer, err = ssh.ParsePrivateKey(keyBytes)
			if err != nil {
				var missingErr *ssh.PassphraseMissingError
				if errors.As(err, &missingErr) {
					resp, reqErr := requestChallenge(model.AuthChallenge{
						SessionID:   sessionID,
						HostID:      host.ID,
						HostName:    host.Name,
						Kind:        "passphrase",
						Title:       fmt.Sprintf("输入私钥密码短语 - %s", host.Name),
						Instruction: "该 SSH 私钥已加密，请输入私钥密码短语（Passphrase）。",
						Prompts:     []model.PromptItem{{Prompt: "私钥密码短语", Echo: false}},
					})
					if reqErr != nil {
						return nil, nil, reqErr
					}
					if !resp.Approved || len(resp.Answers) == 0 {
						return nil, nil, errors.New("已取消私钥认证")
					}
					passphrase = resp.Answers[0]
					signer, err = ssh.ParsePrivateKeyWithPassphrase(keyBytes, []byte(passphrase))
					if err == nil && resp.Remember {
						tracker.set("passphrase", passphrase, true)
					}
				}
			}
		}
		if err != nil {
			return nil, nil, fmt.Errorf("解析 SSH 私钥失败: %w", err)
		}
		methods = append(methods, ssh.PublicKeys(signer))
		methods = append(methods, kbdInteractive(secrets.Password))
		methods = append(methods, makeRetryablePassword(secrets.Password))

	case model.AuthKeyboardInteractive:
		methods = append(methods, kbdInteractive(""))
		methods = append(methods, makeRetryablePassword(""))

	default: // AuthPassword
		initialPwd := req.TempPassword
		if initialPwd == "" {
			initialPwd = secrets.Password
		}
		methods = append(methods, makeRetryablePassword(initialPwd))
		methods = append(methods, kbdInteractive(initialPwd))
	}

	return methods, tracker, nil
}

func (s *SSHSession) dispatchBytes(data []byte) {
	if len(data) == 0 {
		return
	}
	s.attachMu.Lock()
	if !s.attached {
		// Buffer initial banner/prompt until XTermView mounts and calls Attach().
		if s.backlog.Len()+len(data) > maxPreAttachBacklog {
			excess := s.backlog.Len() + len(data) - maxPreAttachBacklog
			if excess >= s.backlog.Len() {
				s.backlog.Reset()
			} else {
				s.backlog.Next(excess)
			}
		}
		s.backlog.Write(data)
		s.attachMu.Unlock()
		return
	}
	s.attachMu.Unlock()

	if s.emit != nil {
		s.emit("terminal:data", TerminalDataEvent{
			SessionID: s.info.SessionID,
			DataB64:   base64.StdEncoding.EncodeToString(data),
		})
	}
}

// Attach flushes and returns any pre-mount buffered output and switches the session to live streaming.
func (s *SSHSession) Attach() string {
	s.attachMu.Lock()
	defer s.attachMu.Unlock()
	s.attached = true
	if s.backlog.Len() == 0 {
		return ""
	}
	out := base64.StdEncoding.EncodeToString(s.backlog.Bytes())
	s.backlog.Reset()
	return out
}

func (s *SSHSession) startOutputLoop(stdout, stderr io.Reader) {
	chunks := make(chan []byte, 256)

	pump := func(r io.Reader) {
		buf := make([]byte, 8192)
		for {
			n, err := r.Read(buf)
			if n > 0 {
				cp := make([]byte, n)
				copy(cp, buf[:n])
				select {
				case chunks <- cp:
				case <-s.stopCh:
					return
				}
			}
			if err != nil {
				return
			}
		}
	}

	go pump(stdout)
	go pump(stderr)

	go func() {
		var acc bytes.Buffer
		ticker := time.NewTicker(4 * time.Millisecond)
		defer ticker.Stop()

		flush := func() {
			if acc.Len() == 0 {
				return
			}
			cp := make([]byte, acc.Len())
			copy(cp, acc.Bytes())
			acc.Reset()
			s.dispatchBytes(cp)
		}

		for {
			select {
			case <-s.stopCh:
				for {
					select {
					case rem := <-chunks:
						acc.Write(rem)
					default:
						flush()
						return
					}
				}
			case data := <-chunks:
				acc.Write(data)
				// Immediately push small interactive keystroke echoes (0ms wait); only batch sustained floods.
				if len(chunks) == 0 || acc.Len() >= 16*1024 {
					flush()
				}
			case <-ticker.C:
				flush()
			}
		}
	}()
}

func (s *SSHSession) startKeepAlive() {
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-s.stopCh:
				return
			case <-ticker.C:
				errCh := make(chan error, 1)
				go func() {
					_, _, err := s.client.SendRequest("keepalive@openssh.com", true, nil)
					errCh <- err
				}()
				select {
				case err := <-errCh:
					if err != nil {
						_ = s.closeWithReason("连接超时断开")
						return
					}
				case <-time.After(10 * time.Second):
					_ = s.closeWithReason("心跳无响应，连接已断开")
					return
				case <-s.stopCh:
					return
				}
			}
		}
	}()
}

func (s *SSHSession) waitClose() {
	err := s.sshSess.Wait()
	reason := "会话已退出"
	if err != nil && !errors.Is(err, io.EOF) {
		reason = fmt.Sprintf("连接断开: %v", err)
	}
	_ = s.closeWithReason(reason)
}

func (s *SSHSession) Info() model.SessionInfo { return s.info }

func (s *SSHSession) Write(data []byte) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := s.stdin.Write(data)
	return err
}

func (s *SSHSession) Resize(cols, rows int) error {
	if cols <= 0 || rows <= 0 {
		return nil
	}
	return s.sshSess.WindowChange(rows, cols)
}

func (s *SSHSession) SSHClient() *ssh.Client { return s.client }

func (s *SSHSession) Close() error { return s.closeWithReason("用户关闭连接") }

func (s *SSHSession) closeWithReason(reason string) error {
	s.closeOnce.Do(func() {
		close(s.stopCh)
		_ = s.stdin.Close()
		_ = s.sshSess.Close()
		_ = s.client.Close()
		closeJumpClients(s.jumpClients)
		if s.onClosed != nil {
			s.onClosed(s.info.SessionID)
		}
		if s.emit != nil {
			s.emit("terminal:closed", TerminalClosedEvent{
				SessionID: s.info.SessionID,
				Reason:    reason,
			})
		}
	})
	return nil
}
