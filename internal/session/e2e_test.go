package session_test

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"XinShell/internal/model"
	"XinShell/internal/session"
	"XinShell/internal/store"
	"XinShell/internal/tunnel"

	"golang.org/x/crypto/ssh"
)

// startTestSSHServer launches a real in-memory SSH server supporting password auth, publickey auth,
// PTY shell with immediate banner/prompt, and direct-tcpip port forwarding.
func startTestSSHServer(t *testing.T, validUser, validPass string, authorizedPub ssh.PublicKey) (string, int, func()) {
	t.Helper()

	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	hostSigner, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}

	srvCfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, pass []byte) (*ssh.Permissions, error) {
			if c.User() == validUser && string(pass) == validPass {
				return &ssh.Permissions{}, nil
			}
			return nil, errors.New("invalid password")
		},
		PublicKeyCallback: func(c ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if authorizedPub != nil && c.User() == validUser && string(key.Marshal()) == string(authorizedPub.Marshal()) {
				return &ssh.Permissions{}, nil
			}
			return nil, errors.New("unauthorized key")
		},
	}
	srvCfg.AddHostKey(hostSigner)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	stop := make(chan struct{})
	go func() {
		for {
			conn, aErr := ln.Accept()
			if aErr != nil {
				select {
				case <-stop:
					return
				default:
					return
				}
			}
			go handleTestConn(conn, srvCfg)
		}
	}()

	tcpAddr := ln.Addr().(*net.TCPAddr)
	return "127.0.0.1", tcpAddr.Port, func() {
		close(stop)
		_ = ln.Close()
	}
}

func handleTestConn(raw net.Conn, cfg *ssh.ServerConfig) {
	defer raw.Close()
	_, chans, reqs, err := ssh.NewServerConn(raw, cfg)
	if err != nil {
		return
	}
	go ssh.DiscardRequests(reqs)

	for newCh := range chans {
		switch newCh.ChannelType() {
		case "session":
			ch, requests, err := newCh.Accept()
			if err != nil {
				continue
			}
			go func(c ssh.Channel, in <-chan *ssh.Request) {
				defer c.Close()
				for req := range in {
					switch req.Type {
					case "pty-req", "window-change":
						_ = req.Reply(true, nil)
					case "shell":
						_ = req.Reply(true, nil)
						// Immediately send welcome banner & prompt before client UI can mount!
						_, _ = io.WriteString(c, "WELCOME-XINSHELL-BANNER\r\nroot@test:~# ")
						go func() {
							buf := make([]byte, 1024)
							for {
								n, rErr := c.Read(buf)
								if n > 0 {
									_, _ = c.Write([]byte("ECHO:" + string(buf[:n])))
								}
								if rErr != nil {
									return
								}
							}
						}()
					default:
						_ = req.Reply(false, nil)
					}
				}
			}(ch, requests)

		case "direct-tcpip":
			var d struct {
				DestAddr string
				DestPort uint32
				OrigAddr string
				OrigPort uint32
			}
			if err := ssh.Unmarshal(newCh.ExtraData(), &d); err != nil {
				_ = newCh.Reject(ssh.Prohibited, "bad payload")
				continue
			}
			targetConn, err := net.Dial("tcp", net.JoinHostPort(d.DestAddr, fmt.Sprintf("%d", d.DestPort)))
			if err != nil {
				_ = newCh.Reject(ssh.ConnectionFailed, err.Error())
				continue
			}
			ch, _, err := newCh.Accept()
			if err != nil {
				_ = targetConn.Close()
				continue
			}
			go func() {
				defer ch.Close()
				defer targetConn.Close()
				go io.Copy(targetConn, ch)
				_, _ = io.Copy(ch, targetConn)
			}()
		default:
			_ = newCh.Reject(ssh.UnknownChannelType, "unsupported")
		}
	}
}

func newTempStore(t *testing.T) *store.Store {
	t.Helper()
	t.Setenv("APPDATA", t.TempDir())
	st, err := store.New()
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func TestEndToEndSSHAuthRetryBacklogAndTunnel(t *testing.T) {
	// Generate client ed25519 key pair for private key test
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	sshPub, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	privBlock, err := ssh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatal(err)
	}
	privPEM := string(pem.EncodeToMemory(privBlock))

	hostIP, port, cleanupServer := startTestSSHServer(t, "root", "correct-pass-999", sshPub)
	defer cleanupServer()

	st := newTempStore(t)

	var broker *session.AuthBroker
	hostKeyPromptCount := 0
	passwordRetryCount := 0

	emit := func(event string, data ...interface{}) {
		if event != "auth:challenge" || len(data) == 0 {
			return
		}
		ch := data[0].(model.AuthChallenge)
		go func() {
			switch ch.Kind {
			case "host-key":
				hostKeyPromptCount++
				broker.Respond(model.AuthChallengeResponse{
					ChallengeID: ch.ChallengeID,
					Approved:    true,
				})
			case "password":
				passwordRetryCount++
				broker.Respond(model.AuthChallengeResponse{
					ChallengeID: ch.ChallengeID,
					Approved:    true,
					Answers:     []string{"correct-pass-999"},
					Remember:    true,
				})
			}
		}()
	}

	broker = session.NewAuthBroker(emit)
	mgr := session.NewManager(st, broker, emit)
	defer mgr.CloseAll()

	// 1. Save host with WRONG initial password -> verify host-key trust + interactive password retry + remember!
	savedHost, err := st.SaveHost(model.HostConfig{
		Name:             "TestVPS",
		Protocol:         model.ProtocolSSH,
		Host:             hostIP,
		Port:             port,
		Username:         "root",
		AuthType:         model.AuthPassword,
		RememberPassword: true,
		Password:         "wrong-initial-pass",
	})
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	info, err := mgr.Connect(ctx, model.ConnectRequest{HostID: savedHost.ID, Cols: 80, Rows: 24})
	if err != nil {
		t.Fatalf("expected retryable password login to succeed, got: %v", err)
	}
	if hostKeyPromptCount != 1 {
		t.Fatalf("expected 1 host-key prompt on first connect, got %d", hostKeyPromptCount)
	}
	if passwordRetryCount != 1 {
		t.Fatalf("expected 1 interactive password retry prompt after wrong password, got %d", passwordRetryCount)
	}

	// Verify updated password was persisted after successful retry
	sec, err := st.GetHostSecrets(savedHost.ID)
	if err != nil || sec.Password != "correct-pass-999" {
		t.Fatalf("expected remembered password to update to correct-pass-999, got %q err=%v", sec.Password, err)
	}

	// 2. Wait briefly before Attach() to verify pre-mount backlog preserves initial banner/prompt!
	time.Sleep(80 * time.Millisecond)
	backlogB64 := mgr.Attach(info.SessionID)
	rawBacklog, err := base64.StdEncoding.DecodeString(backlogB64)
	if err != nil {
		t.Fatalf("decode backlog failed: %v", err)
	}
	if !strings.Contains(string(rawBacklog), "WELCOME-XINSHELL-BANNER") {
		t.Fatalf("expected initial banner in backlog, got %q", string(rawBacklog))
	}

	// 3. Test SSH Local Port Forwarding (-L) over the active session
	echoLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer echoLn.Close()
	go func() {
		for {
			c, aErr := echoLn.Accept()
			if aErr != nil {
				return
			}
			go func(conn net.Conn) {
				defer conn.Close()
				_, _ = io.WriteString(conn, "TUNNEL-OK")
			}(c)
		}
	}()

	tunSvc := tunnel.NewService(mgr)
	defer tunSvc.Cleanup(info.SessionID)
	rule, err := tunSvc.Start(info.SessionID, "Echo", "local", "127.0.0.1:0", echoLn.Addr().String())
	if err != nil {
		t.Fatalf("Start tunnel failed: %v", err)
	}

	tConn, err := net.DialTimeout("tcp", rule.LocalAddr, 3*time.Second)
	if err != nil {
		t.Fatalf("dial local tunnel failed: %v", err)
	}
	got, _ := io.ReadAll(tConn)
	_ = tConn.Close()
	if string(got) != "TUNNEL-OK" {
		t.Fatalf("expected TUNNEL-OK through SSH tunnel, got %q", string(got))
	}

	// 4. Test private key login with saved known_host (0 additional host-key prompts!)
	keyPath := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(keyPath, []byte(privPEM), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := mgr.TestHost(ctx, model.HostConfig{
		Name:           "KeyTest",
		Protocol:       model.ProtocolSSH,
		Host:           hostIP,
		Port:           port,
		Username:       "root",
		AuthType:       model.AuthPrivateKey,
		PrivateKeyPath: keyPath,
	}); err != nil {
		t.Fatalf("TestHost with private key failed: %v", err)
	}
	if hostKeyPromptCount != 1 {
		t.Fatalf("expected known_hosts cache to prevent second host-key prompt, got %d", hostKeyPromptCount)
	}

	// 5. TestHost credential isolation: metadata-only edit reuses saved password; identity change MUST NOT send old password
	notesOnly := savedHost
	notesOnly.Notes = "updated note only"
	notesOnly.Password = ""
	if err := mgr.TestHost(ctx, notesOnly); err != nil {
		t.Fatalf("TestHost after notes-only edit should reuse saved password, got: %v", err)
	}

	// Identity change (username changed) with blank password must NOT reuse saved password and must NOT overwrite stored secret
	changedUser := savedHost
	changedUser.Username = "different-user"
	changedUser.Password = ""
	changedUser.RememberPassword = true
	// Use a broker that enters a different temp password with Remember=true; must NOT reuse old password or overwrite savedHost
	var isolatedBroker *session.AuthBroker
	isolatedBroker = session.NewAuthBroker(func(event string, data ...interface{}) {
		if event != "auth:challenge" || len(data) == 0 {
			return
		}
		ch := data[0].(model.AuthChallenge)
		go func() {
			if ch.Kind == "password" {
				// Simulate user entering a different temp password with Remember=true; must NOT overwrite savedHost
				isolatedBroker.Respond(model.AuthChallengeResponse{
					ChallengeID: ch.ChallengeID,
					Approved:    true,
					Answers:     []string{"temp-unsaved-pass"},
					Remember:    true,
				})
			} else {
				isolatedBroker.Respond(model.AuthChallengeResponse{ChallengeID: ch.ChallengeID, Approved: true})
			}
		}()
	})
	isolatedMgr := session.NewManager(st, isolatedBroker, func(string, ...interface{}) {})
	defer isolatedMgr.CloseAll()
	if err := isolatedMgr.TestHost(ctx, changedUser); err == nil {
		t.Fatalf("expected TestHost with changed username and wrong temp password to fail")
	}
	secAfterTest, err := st.GetHostSecrets(savedHost.ID)
	if err != nil || secAfterTest.Password != "correct-pass-999" {
		t.Fatalf("TestHost must never overwrite original saved password, got %q err=%v", secAfterTest.Password, err)
	}

	// 6. Tunnel Stop() must terminate already-established long-lived connections immediately
	holdLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer holdLn.Close()
	holdRelease := make(chan struct{})
	defer close(holdRelease)
	go func() {
		for {
			c, aErr := holdLn.Accept()
			if aErr != nil {
				return
			}
			go func(conn net.Conn) {
				defer conn.Close()
				_, _ = io.WriteString(conn, "HOLD-READY")
				<-holdRelease
			}(c)
		}
	}()

	holdRule, err := tunSvc.Start(info.SessionID, "Hold", "local", "127.0.0.1:0", holdLn.Addr().String())
	if err != nil {
		t.Fatalf("Start hold tunnel failed: %v", err)
	}
	liveConn, err := net.DialTimeout("tcp", holdRule.LocalAddr, 3*time.Second)
	if err != nil {
		t.Fatalf("dial hold tunnel failed: %v", err)
	}
	defer liveConn.Close()
	buf := make([]byte, 10)
	if _, err := io.ReadFull(liveConn, buf); err != nil || string(buf) != "HOLD-READY" {
		t.Fatalf("expected HOLD-READY, got %q err=%v", string(buf), err)
	}

	// Stop the tunnel while liveConn is still open and holding!
	tunSvc.Stop(holdRule.ID)
	_ = liveConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	one := make([]byte, 1)
	if _, err := liveConn.Read(one); err == nil {
		t.Fatalf("expected established tunnel connection to close after Stop()")
	} else if os.IsTimeout(err) {
		t.Fatalf("established tunnel connection timed out instead of closing on Stop(): %v", err)
	}
}
