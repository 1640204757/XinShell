package mcp

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"XinShell/internal/model"
	"XinShell/internal/monitor"
	"XinShell/internal/session"
	"XinShell/internal/sftp"
	"XinShell/internal/store"
)

// Server provides a lightweight local MCP JSON-RPC 2.0 HTTP endpoint for AI clients.
type Server struct {
	opMu    sync.Mutex // serializes ApplyConfig and Stop lifecycle transitions
	mu      sync.Mutex
	srv     *http.Server
	running bool
	cfg     model.MCPSettings
	logs    []string

	store   *store.Store
	manager *session.Manager
	sftp    *sftp.Service
	monitor *monitor.Service
}

// limitedBuffer is a concurrency-safe bounded buffer for capturing combined SSH stdout/stderr.
type limitedBuffer struct {
	mu        sync.Mutex
	buf       bytes.Buffer
	limit     int
	truncated bool
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	rem := b.limit - b.buf.Len()
	if rem > 0 {
		if len(p) > rem {
			b.buf.Write(p[:rem])
			b.truncated = true
		} else {
			b.buf.Write(p)
		}
	} else {
		b.truncated = true
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.truncated {
		return b.buf.String() + "\n...[输出超过 64KB 已截断]"
	}
	return b.buf.String()
}

var dangerousPattern = regexp.MustCompile(`(?i)(^|[;&|\s])(rm\s+-rf\s+/(\s|$)|mkfs(\.|\s)|dd\s+if=|shutdown|reboot|poweroff|halt|:\(\)\s*\{)`)

// NewServer constructs an embedded MCP server.
func NewServer(st *store.Store, mgr *session.Manager, sf *sftp.Service, mon *monitor.Service) *Server {
	return &Server{
		store:   st,
		manager: mgr,
		sftp:    sf,
		monitor: mon,
		logs:    []string{},
	}
}

func (s *Server) addLog(msg string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), msg)
	s.logs = append(s.logs, entry)
	if len(s.logs) > 40 {
		s.logs = s.logs[len(s.logs)-40:]
	}
}

// InitConfig loads persisted MCP config so Status() always reflects valid port and token even when stopped.
func (s *Server) InitConfig(cfg model.MCPSettings) {
	s.mu.Lock()
	s.cfg = cfg
	s.mu.Unlock()
}

// ApplyConfig starts, restarts, or stops the local MCP server according to settings.
func (s *Server) ApplyConfig(cfg model.MCPSettings) error {
	s.opMu.Lock()
	defer s.opMu.Unlock()

	if cfg.Enabled && strings.TrimSpace(cfg.AuthToken) == "" {
		return errors.New("拒绝在未设置 Bearer Token 时启动 MCP 服务")
	}

	s.stopInternal()

	s.mu.Lock()
	s.cfg = cfg
	s.mu.Unlock()

	if !cfg.Enabled {
		return nil
	}
	return s.startLocked(cfg)
}

func (s *Server) startLocked(cfg model.MCPSettings) error {
	addr := fmt.Sprintf("127.0.0.1:%d", cfg.Port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("启动本地 MCP 服务失败 (%s): %w", addr, err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/mcp", s.handleMCP)
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok","service":"XinShell-MCP"}`))
	})

	httpSrv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}

	s.mu.Lock()
	s.srv = httpSrv
	s.running = true
	s.cfg = cfg
	s.mu.Unlock()

	s.addLog(fmt.Sprintf("MCP 服务已监听 http://%s/mcp (执行写命令=%v)", addr, cfg.AllowWriteExec))

	go func() {
		if err := httpSrv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			s.addLog("MCP 服务异常退出: " + err.Error())
			s.mu.Lock()
			s.running = false
			s.mu.Unlock()
		}
	}()
	return nil
}

// Stop gracefully shuts down the MCP HTTP server.
func (s *Server) Stop() {
	s.opMu.Lock()
	defer s.opMu.Unlock()
	s.stopInternal()
}

func (s *Server) stopInternal() {
	s.mu.Lock()
	srv := s.srv
	wasRunning := s.running
	s.srv = nil
	s.running = false
	s.mu.Unlock()

	if srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
		if wasRunning {
			s.addLog("MCP 服务已停止")
		}
	}
}

// Status returns live status and recent access logs for the frontend.
func (s *Server) Status() model.MCPStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	logsCopy := make([]string, len(s.logs))
	copy(logsCopy, s.logs)
	return model.MCPStatus{
		Running:        s.running,
		URL:            fmt.Sprintf("http://127.0.0.1:%d/mcp", s.cfg.Port),
		Port:           s.cfg.Port,
		AllowWriteExec: s.cfg.AllowWriteExec,
		AuthToken:      s.cfg.AuthToken,
		RecentLogs:     logsCopy,
	}
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      interface{}     `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string      `json:"jsonrpc"`
	ID      interface{} `json:"id"`
	Result  interface{} `json:"result,omitempty"`
	Error   *rpcError   `json:"error,omitempty"`
}

func isAllowedLocalOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func (s *Server) handleMCP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			Error:   &rpcError{Code: -32600, Message: "Use HTTP POST for MCP JSON-RPC"},
		})
		return
	}

	// Enforce exact Origin host verification per MCP 2025-03-26 Streamable HTTP specification
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		if !isAllowedLocalOrigin(origin) {
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(rpcResponse{
				JSONRPC: "2.0",
				Error:   &rpcError{Code: -32002, Message: "Forbidden Origin"},
			})
			return
		}
	}

	s.mu.Lock()
	token := s.cfg.AuthToken
	allowExec := s.cfg.AllowWriteExec
	s.mu.Unlock()

	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	expected := "Bearer " + token
	if token == "" || subtle.ConstantTimeCompare([]byte(authHeader), []byte(expected)) != 1 {
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			Error:   &rpcError{Code: -32001, Message: "Unauthorized: invalid Bearer token"},
		})
		return
	}

	var req rpcRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			Error:   &rpcError{Code: -32700, Message: "Invalid JSON payload"},
		})
		return
	}

	switch req.Method {
	case "initialize":
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]interface{}{
				"protocolVersion": "2025-03-26",
				"capabilities": map[string]interface{}{
					"tools": map[string]interface{}{},
				},
				"serverInfo": map[string]interface{}{
					"name":    "XinShell",
					"version": "1.0.0",
				},
			},
		})
	case "notifications/initialized":
		w.WriteHeader(http.StatusAccepted)
	case "ping":
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  map[string]interface{}{},
		})
	case "tools/list":
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  map[string]interface{}{"tools": toolDefinitions()},
		})
	case "tools/call":
		var params struct {
			Name      string                 `json:"name"`
			Arguments map[string]interface{} `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil {
			_ = json.NewEncoder(w).Encode(rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: -32602, Message: "Invalid tool call params"},
			})
			return
		}
		text, isErr := s.callTool(params.Name, params.Arguments, allowExec)
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]interface{}{
				"content": []map[string]string{{"type": "text", "text": text}},
				"isError": isErr,
			},
		})
	default:
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &rpcError{Code: -32601, Message: "Method not found: " + req.Method},
		})
	}
}

func toolDefinitions() []map[string]interface{} {
	return []map[string]interface{}{
		{
			"name":        "list_hosts",
			"description": "List saved XinShell host metadata (no passwords or keys are ever returned).",
			"inputSchema": map[string]interface{}{"type": "object", "properties": map[string]interface{}{}},
		},
		{
			"name":        "list_sessions",
			"description": "List currently connected active terminal sessions.",
			"inputSchema": map[string]interface{}{"type": "object", "properties": map[string]interface{}{}},
		},
		{
			"name":        "get_server_metrics",
			"description": "Collect real-time CPU, memory, disk, network and top processes from an active SSH session.",
			"inputSchema": map[string]interface{}{
				"type":     "object",
				"required": []string{"sessionId"},
				"properties": map[string]interface{}{
					"sessionId": map[string]interface{}{"type": "string", "description": "Active SSH sessionId"},
				},
			},
		},
		{
			"name":        "list_remote_dir",
			"description": "List files and directories over SFTP for an active SSH session.",
			"inputSchema": map[string]interface{}{
				"type":     "object",
				"required": []string{"sessionId"},
				"properties": map[string]interface{}{
					"sessionId": map[string]interface{}{"type": "string"},
					"path":      map[string]interface{}{"type": "string", "description": "Remote directory path (default home)"},
				},
			},
		},
		{
			"name":        "read_remote_file",
			"description": "Read a remote text file (logs, configs, up to 2MB) from an active SSH session.",
			"inputSchema": map[string]interface{}{
				"type":     "object",
				"required": []string{"sessionId", "path"},
				"properties": map[string]interface{}{
					"sessionId": map[string]interface{}{"type": "string"},
					"path":      map[string]interface{}{"type": "string"},
				},
			},
		},
		{
			"name":        "exec_command",
			"description": "Execute a shell command on an active SSH session. Requires AllowWriteExec to be enabled in XinShell MCP settings.",
			"inputSchema": map[string]interface{}{
				"type":     "object",
				"required": []string{"sessionId", "command"},
				"properties": map[string]interface{}{
					"sessionId": map[string]interface{}{"type": "string"},
					"command":   map[string]interface{}{"type": "string"},
				},
			},
		},
	}
}

func strArg(args map[string]interface{}, key string) string {
	if args == nil {
		return ""
	}
	v, ok := args[key]
	if !ok || v == nil {
		return ""
	}
	s, _ := v.(string)
	return strings.TrimSpace(s)
}

func (s *Server) callTool(name string, args map[string]interface{}, allowExec bool) (string, bool) {
	s.addLog(fmt.Sprintf("调用工具 %s", name))
	switch name {
	case "list_hosts":
		raw, _ := json.MarshalIndent(s.store.ListHosts(), "", "  ")
		return string(raw), false

	case "list_sessions":
		raw, _ := json.MarshalIndent(s.manager.ListSessions(), "", "  ")
		return string(raw), false

	case "get_server_metrics":
		sid := strArg(args, "sessionId")
		m, err := s.monitor.Collect(sid)
		if err != nil {
			return err.Error(), true
		}
		raw, _ := json.MarshalIndent(m, "", "  ")
		return string(raw), false

	case "list_remote_dir":
		sid := strArg(args, "sessionId")
		p := strArg(args, "path")
		res, err := s.sftp.ListDir(sid, p)
		if err != nil {
			return err.Error(), true
		}
		raw, _ := json.MarshalIndent(res, "", "  ")
		return string(raw), false

	case "read_remote_file":
		sid := strArg(args, "sessionId")
		p := strArg(args, "path")
		text, err := s.sftp.ReadTextFile(sid, p)
		if err != nil {
			return err.Error(), true
		}
		return text, false

	case "exec_command":
		if !allowExec {
			return "安全锁已开启：当前 MCP 处于只读模式，请在 XinShell 的 MCP 设置中开启「允许 AI 执行命令」后再试。", true
		}
		sid := strArg(args, "sessionId")
		cmdStr := strArg(args, "command")
		if cmdStr == "" {
			return "command 不能为空", true
		}
		if dangerousPattern.MatchString(cmdStr) {
			s.addLog(fmt.Sprintf("已拦截高危命令 (session=%s)", sid))
			return "高危命令已被 XinShell 安全策略拦截", true
		}
		client, err := s.manager.GetSSHClient(sid)
		if err != nil {
			return err.Error(), true
		}

		type execResult struct {
			out string
			err error
		}
		done := make(chan execResult, 1)
		var (
			sessMu   sync.Mutex
			activeSS interface{ Close() error }
			aborted  bool
		)
		go func() {
			sshSess, sErr := client.NewSession()
			if sErr != nil {
				done <- execResult{err: sErr}
				return
			}
			sessMu.Lock()
			if aborted {
				sessMu.Unlock()
				_ = sshSess.Close()
				return
			}
			activeSS = sshSess
			sessMu.Unlock()
			defer sshSess.Close()

			outBuf := &limitedBuffer{limit: 64 * 1024}
			sshSess.Stdout = outBuf
			sshSess.Stderr = outBuf
			runErr := sshSess.Run(cmdStr)
			done <- execResult{out: outBuf.String(), err: runErr}
		}()

		timer := time.NewTimer(30 * time.Second)
		defer timer.Stop()
		select {
		case res := <-done:
			if res.err != nil {
				if res.out == "" {
					return res.err.Error(), true
				}
				return fmt.Sprintf("Exit error: %v\n%s", res.err, res.out), true
			}
			return res.out, false
		case <-timer.C:
			sessMu.Lock()
			aborted = true
			ss := activeSS
			sessMu.Unlock()
			if ss != nil {
				_ = ss.Close()
				return "命令执行超时（30s）", true
			}
			return "建立 SSH 执行通道超时（30s，连接可能已僵死）", true
		}

	default:
		return "未知工具: " + name, true
	}
}
