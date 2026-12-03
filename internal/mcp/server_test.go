package mcp

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"XinShell/internal/model"
)

func TestMCPAuthAndSecurityGuard(t *testing.T) {
	srv := &Server{
		cfg: model.MCPSettings{
			Enabled:        true,
			Port:           18923,
			AllowWriteExec: false,
			AuthToken:      "secret-token-123",
		},
	}

	// 1. Unauthorized request must be rejected
	req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	w := httptest.NewRecorder()
	srv.handleMCP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", w.Code)
	}

	// 2. Authorized tools/list succeeds
	req2 := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`))
	req2.Header.Set("Authorization", "Bearer secret-token-123")
	w2 := httptest.NewRecorder()
	srv.handleMCP(w2, req2)
	if w2.Code != http.StatusOK || !bytes.Contains(w2.Body.Bytes(), []byte("exec_command")) {
		t.Fatalf("expected 200 with tools list, got %d body=%s", w2.Code, w2.Body.String())
	}

	// 3. Read-only lock blocks exec_command
	text, isErr := srv.callTool("exec_command", map[string]interface{}{"sessionId": "s1", "command": "ls"}, false)
	if !isErr || !strings.Contains(text, "只读模式") {
		t.Fatalf("expected read-only guard, got isErr=%v text=%q", isErr, text)
	}

	// 4. Dangerous command blocked even when AllowWriteExec is true
	text, isErr = srv.callTool("exec_command", map[string]interface{}{"sessionId": "s1", "command": "rm -rf /"}, true)
	if !isErr || !strings.Contains(text, "安全策略拦截") {
		t.Fatalf("expected dangerous command block, got isErr=%v text=%q", isErr, text)
	}

	// 5. Strict Origin host validation (rejects prefix-spoofed external domains)
	for _, badOrigin := range []string{
		"http://localhost.evil.com",
		"http://127.0.0.1.attacker.com",
		"https://localhost@evil.com",
		"ftp://127.0.0.1",
	} {
		r := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":3,"method":"tools/list"}`))
		r.Header.Set("Authorization", "Bearer secret-token-123")
		r.Header.Set("Origin", badOrigin)
		rr := httptest.NewRecorder()
		srv.handleMCP(rr, r)
		if rr.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for spoofed origin %q, got %d", badOrigin, rr.Code)
		}
	}
	for _, goodOrigin := range []string{
		"http://localhost:3000",
		"http://127.0.0.1:18923",
		"http://[::1]:5173",
	} {
		r := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":4,"method":"tools/list"}`))
		r.Header.Set("Authorization", "Bearer secret-token-123")
		r.Header.Set("Origin", goodOrigin)
		rr := httptest.NewRecorder()
		srv.handleMCP(rr, r)
		if rr.Code != http.StatusOK {
			t.Fatalf("expected 200 for local origin %q, got %d", goodOrigin, rr.Code)
		}
	}
}
