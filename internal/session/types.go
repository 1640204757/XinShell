package session

import (
	"XinShell/internal/model"

	"golang.org/x/crypto/ssh"
)

// TerminalSession is the unified transport abstraction shared by SSH and Serial sessions.
type TerminalSession interface {
	Info() model.SessionInfo
	Attach() string // Returns base64-encoded buffered output received prior to UI mount and enables live streaming
	Write(data []byte) error
	Resize(cols, rows int) error
	Close() error
	SSHClient() *ssh.Client // nil for non-SSH sessions
}

// TerminalDataEvent is emitted to the frontend with base64-encoded raw PTY bytes.
type TerminalDataEvent struct {
	SessionID string `json:"sessionId"`
	DataB64   string `json:"dataB64"`
}

// TerminalClosedEvent notifies the frontend that a session closed.
type TerminalClosedEvent struct {
	SessionID string `json:"sessionId"`
	Reason    string `json:"reason"`
}
