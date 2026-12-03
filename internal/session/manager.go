package session

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"XinShell/internal/model"
	"XinShell/internal/store"

	"github.com/google/uuid"
	"golang.org/x/crypto/ssh"
)

// Manager manages all active terminal sessions (SSH & Serial).
type Manager struct {
	mu       sync.RWMutex
	closing  bool
	sessions map[string]TerminalSession
	store    *store.Store
	broker   *AuthBroker
	emit     Emitter
	onRemove func(sessionID string)
}

// NewManager creates a session manager.
func NewManager(st *store.Store, broker *AuthBroker, emit Emitter) *Manager {
	return &Manager{
		sessions: make(map[string]TerminalSession),
		store:    st,
		broker:   broker,
		emit:     emit,
	}
}

// SetOnRemove registers a cleanup callback invoked when a session closes.
func (m *Manager) SetOnRemove(fn func(sessionID string)) {
	m.mu.Lock()
	m.onRemove = fn
	m.mu.Unlock()
}

// Connect opens a new SSH or Serial terminal session for the specified host.
func (m *Manager) Connect(ctx context.Context, req model.ConnectRequest) (model.SessionInfo, error) {
	m.mu.RLock()
	isClosing := m.closing
	m.mu.RUnlock()
	if isClosing {
		return model.SessionInfo{}, errors.New("应用正在退出")
	}

	secrets, err := m.store.GetHostSecrets(req.HostID)
	if err != nil {
		return model.SessionInfo{}, err
	}

	sessionID := uuid.NewString()
	var closedEarly bool

	onClosed := func(id string) {
		m.mu.Lock()
		closedEarly = true
		delete(m.sessions, id)
		cb := m.onRemove
		m.mu.Unlock()
		if cb != nil {
			cb(id)
		}
	}

	var sess TerminalSession
	switch secrets.Host.Protocol {
	case model.ProtocolSSH, "":
		sess, err = dialSSH(ctx, sessionID, secrets, req, m.store, m.broker, m.emit, onClosed)
	case model.ProtocolSerial:
		sess, err = openSerial(sessionID, secrets.Host, m.emit, onClosed)
	default:
		return model.SessionInfo{}, fmt.Errorf("协议 %s 请使用专用启动入口", secrets.Host.Protocol)
	}
	if err != nil {
		return model.SessionInfo{}, err
	}

	m.mu.Lock()
	if m.closing || closedEarly {
		m.mu.Unlock()
		_ = sess.Close()
		return model.SessionInfo{}, errors.New("会话在建立后立即断开")
	}
	m.sessions[sessionID] = sess
	m.mu.Unlock()

	return sess.Info(), nil
}

// TestHost verifies SSH connectivity for an unsaved or edited host config.
func (m *Manager) TestHost(ctx context.Context, cfg model.HostConfig) error {
	if cfg.Protocol != "" && cfg.Protocol != model.ProtocolSSH {
		return errors.New("连接测试目前仅支持 SSH 协议")
	}
	secrets := &store.HostSecrets{
		Host:              cfg,
		Password:          cfg.Password,
		PrivateKeyContent: cfg.PrivateKeyContent,
		Passphrase:        cfg.Passphrase,
	}
	// Only fall back to saved encrypted secrets if host identity (protocol/host/port/username) did NOT change.
	if cfg.ID != "" {
		if existing, err := m.store.GetHostSecrets(cfg.ID); err == nil {
			if !store.HostIdentityChanged(existing.Host, cfg) {
				if secrets.Password == "" && cfg.RememberPassword {
					secrets.Password = existing.Password
				}
				if secrets.PrivateKeyContent == "" && cfg.PrivateKeyPath == "" {
					secrets.PrivateKeyContent = existing.PrivateKeyContent
				}
				if secrets.Passphrase == "" && cfg.RememberPassword {
					secrets.Passphrase = existing.Passphrase
				}
			}
		}
	}
	return TestSSHConnection(ctx, secrets, m.store, m.broker)
}

// Attach flushes initial terminal output received before XTermView mounted and enables live events.
func (m *Manager) Attach(sessionID string) string {
	m.mu.RLock()
	sess, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return ""
	}
	return sess.Attach()
}

// Write sends raw input to a session.
func (m *Manager) Write(sessionID string, data []byte) error {
	m.mu.RLock()
	sess, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return errors.New("会话不存在或已关闭")
	}
	return sess.Write(data)
}

// Resize updates PTY dimensions.
func (m *Manager) Resize(sessionID string, cols, rows int) error {
	m.mu.RLock()
	sess, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return nil
	}
	return sess.Resize(cols, rows)
}

// Close closes a single session.
func (m *Manager) Close(sessionID string) error {
	m.mu.RLock()
	sess, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return nil
	}
	return sess.Close()
}

// CloseAll shuts down every active session cleanly on app exit.
func (m *Manager) CloseAll() {
	m.mu.Lock()
	m.closing = true
	all := make([]TerminalSession, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.mu.Unlock()
	for _, s := range all {
		_ = s.Close()
	}
}

// ListSessions returns metadata for all active sessions.
func (m *Manager) ListSessions() []model.SessionInfo {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]model.SessionInfo, 0, len(m.sessions))
	for _, s := range m.sessions {
		out = append(out, s.Info())
	}
	return out
}

// GetSSHClient returns the underlying *ssh.Client for multiplexing SFTP/Monitor/MCP/Tunnel.
func (m *Manager) GetSSHClient(sessionID string) (*ssh.Client, error) {
	m.mu.RLock()
	sess, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return nil, errors.New("SSH 会话不存在或已关闭")
	}
	client := sess.SSHClient()
	if client == nil {
		return nil, errors.New("当前会话不是 SSH 会话")
	}
	return client, nil
}
