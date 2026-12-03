package tunnel

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"XinShell/internal/model"
	"XinShell/internal/session"

	"github.com/google/uuid"
)

type activeTunnel struct {
	rule       model.TunnelRule
	ln         net.Listener
	ctx        context.Context
	cancel     context.CancelFunc
	activeConn atomic.Int32
	stopOnce   sync.Once

	connMu  sync.Mutex
	stopped bool
	conns   map[net.Conn]struct{}
	wg      sync.WaitGroup
}

func (t *activeTunnel) trackConn(c net.Conn) bool {
	if c == nil {
		return false
	}
	t.connMu.Lock()
	if t.stopped {
		t.connMu.Unlock()
		_ = c.Close()
		return false
	}
	t.conns[c] = struct{}{}
	t.connMu.Unlock()
	return true
}

func (t *activeTunnel) untrackConn(c net.Conn) {
	if c == nil {
		return
	}
	t.connMu.Lock()
	delete(t.conns, c)
	t.connMu.Unlock()
}

func (t *activeTunnel) shutdown() {
	t.stopOnce.Do(func() {
		t.cancel()
		_ = t.ln.Close()

		t.connMu.Lock()
		t.stopped = true
		live := make([]net.Conn, 0, len(t.conns))
		for c := range t.conns {
			live = append(live, c)
		}
		t.conns = make(map[net.Conn]struct{})
		t.connMu.Unlock()

		for _, c := range live {
			_ = c.Close()
		}
	})
	// Wait for all active forwarding goroutines to unwind after connections are closed.
	t.wg.Wait()
}

// Service manages SSH local (-L) and remote (-R) port forwarding tunnels multiplexed over active SSH sessions.
type Service struct {
	mu      sync.RWMutex
	tunnels map[string]*activeTunnel
	manager *session.Manager
}

// NewService creates a port-forwarding manager.
func NewService(mgr *session.Manager) *Service {
	return &Service{
		tunnels: make(map[string]*activeTunnel),
		manager: mgr,
	}
}

// Start creates and launches a local (-L) or remote (-R) port forwarding rule on an active SSH session.
func (s *Service) Start(sessionID, name, direction, localAddr, remoteAddr string) (model.TunnelRule, error) {
	client, err := s.manager.GetSSHClient(sessionID)
	if err != nil {
		return model.TunnelRule{}, err
	}
	localAddr = strings.TrimSpace(localAddr)
	remoteAddr = strings.TrimSpace(remoteAddr)
	if localAddr == "" || remoteAddr == "" {
		return model.TunnelRule{}, errors.New("本地地址和远端地址均不能为空（例如 127.0.0.1:13306）")
	}
	if direction != "local" && direction != "remote" {
		direction = "local"
	}
	if strings.TrimSpace(name) == "" {
		name = fmt.Sprintf("%s -> %s", localAddr, remoteAddr)
	}

	var ln net.Listener
	if direction == "local" {
		ln, err = net.Listen("tcp", localAddr)
		if err != nil {
			return model.TunnelRule{}, fmt.Errorf("监听本地端口失败 (%s): %w", localAddr, err)
		}
	} else {
		ln, err = client.Listen("tcp", remoteAddr)
		if err != nil {
			return model.TunnelRule{}, fmt.Errorf("远端监听端口失败 (%s): %w", remoteAddr, err)
		}
	}

	ctx, cancel := context.WithCancel(context.Background())
	id := uuid.NewString()
	t := &activeTunnel{
		rule: model.TunnelRule{
			ID:         id,
			SessionID:  sessionID,
			Name:       strings.TrimSpace(name),
			Direction:  direction,
			LocalAddr:  ln.Addr().String(),
			RemoteAddr: remoteAddr,
			Active:     true,
		},
		ln:     ln,
		ctx:    ctx,
		cancel: cancel,
		conns:  make(map[net.Conn]struct{}),
	}
	if direction == "remote" {
		t.rule.LocalAddr = localAddr
		t.rule.RemoteAddr = ln.Addr().String()
	}

	s.mu.Lock()
	s.tunnels[id] = t
	s.mu.Unlock()

	// Re-verify the SSH session is still active after registering in s.tunnels so a concurrent
	// Cleanup(sessionID) running before our registration can never leave behind an orphaned listener.
	if curClient, curErr := s.manager.GetSSHClient(sessionID); curErr != nil || curClient != client {
		s.Stop(id)
		return model.TunnelRule{}, errors.New("SSH 会话已关闭，端口转发启动已取消")
	}

	go func() {
		defer s.Stop(id)
		for {
			incoming, accErr := ln.Accept()
			if accErr != nil {
				return
			}
			if !t.trackConn(incoming) {
				continue
			}
			t.wg.Add(1)
			t.activeConn.Add(1)
			go func(src net.Conn) {
				defer t.wg.Done()
				defer t.activeConn.Add(-1)
				defer func() {
					t.untrackConn(src)
					_ = src.Close()
				}()

				var dst net.Conn
				var dErr error
				dialCtx, dialCancel := context.WithTimeout(t.ctx, 15*time.Second)
				if direction == "local" {
					dst, dErr = client.DialContext(dialCtx, "tcp", remoteAddr)
				} else {
					dialer := &net.Dialer{Timeout: 15 * time.Second}
					dst, dErr = dialer.DialContext(dialCtx, "tcp", localAddr)
				}
				dialCancel()
				if dErr != nil {
					return
				}
				if !t.trackConn(dst) {
					return
				}
				defer func() {
					t.untrackConn(dst)
					_ = dst.Close()
				}()

				var copyWG sync.WaitGroup
				copyWG.Add(2)
				go func() {
					defer copyWG.Done()
					_, _ = io.Copy(dst, src)
					if cw, ok := dst.(interface{ CloseWrite() error }); ok {
						_ = cw.CloseWrite()
					}
				}()
				go func() {
					defer copyWG.Done()
					_, _ = io.Copy(src, dst)
					if cw, ok := src.(interface{ CloseWrite() error }); ok {
						_ = cw.CloseWrite()
					}
				}()
				copyWG.Wait()
			}(incoming)
		}
	}()

	return t.rule, nil
}

// Stop closes the listener, cancels pending dials, terminates all active forwarded connections, and removes the rule.
func (s *Service) Stop(id string) {
	s.mu.Lock()
	t, ok := s.tunnels[id]
	if ok {
		delete(s.tunnels, id)
	}
	s.mu.Unlock()
	if ok && t != nil {
		t.shutdown()
	}
}

// Cleanup stops every tunnel (and terminates all active forwarded connections) attached to a closed SSH session.
func (s *Service) Cleanup(sessionID string) {
	s.mu.Lock()
	var toStop []*activeTunnel
	for id, t := range s.tunnels {
		if t.rule.SessionID == sessionID {
			toStop = append(toStop, t)
			delete(s.tunnels, id)
		}
	}
	s.mu.Unlock()
	for _, t := range toStop {
		t.shutdown()
	}
}

// List returns active tunnels for a session (or all if sessionID is empty).
func (s *Service) List(sessionID string) []model.TunnelRule {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]model.TunnelRule, 0, len(s.tunnels))
	for _, t := range s.tunnels {
		if sessionID == "" || t.rule.SessionID == sessionID {
			r := t.rule
			r.ActiveConn = int(t.activeConn.Load())
			out = append(out, r)
		}
	}
	return out
}
