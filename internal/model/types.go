package model

// Protocol defines the supported connection types.
type Protocol string

const (
	ProtocolSSH    Protocol = "ssh"
	ProtocolRDP    Protocol = "rdp"
	ProtocolSerial Protocol = "serial"
)

// AuthType defines how SSH authentication is performed.
type AuthType string

const (
	AuthPassword            AuthType = "password"
	AuthPrivateKey          AuthType = "key"
	AuthKeyboardInteractive AuthType = "keyboard-interactive"
)

// HostConfig represents a saved server or serial connection.
// Sensitive fields (Password, PrivateKeyContent, Passphrase) are never returned to the frontend when listing.
type HostConfig struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Group    string   `json:"group"`
	Protocol Protocol `json:"protocol"`

	// Network settings (SSH / RDP)
	Host       string `json:"host"`
	Port       int    `json:"port"`
	Username   string `json:"username"`
	JumpHostID string `json:"jumpHostId,omitempty"`

	// Authentication settings
	AuthType           AuthType `json:"authType"`
	RememberPassword   bool     `json:"rememberPassword"`
	Password           string   `json:"password,omitempty"`
	HasSavedPassword   bool     `json:"hasSavedPassword"`
	PrivateKeyPath     string   `json:"privateKeyPath,omitempty"`
	PrivateKeyContent  string   `json:"privateKeyContent,omitempty"`
	HasSavedPrivateKey bool     `json:"hasSavedPrivateKey"`
	Passphrase         string   `json:"passphrase,omitempty"`
	HasSavedPassphrase bool     `json:"hasSavedPassphrase"`

	// RDP settings
	RDPWidth      int  `json:"rdpWidth,omitempty"`
	RDPHeight     int  `json:"rdpHeight,omitempty"`
	RDPFullScreen bool `json:"rdpFullScreen,omitempty"`

	// Serial settings
	SerialPort string `json:"serialPort,omitempty"`
	BaudRate   int    `json:"baudRate,omitempty"`
	DataBits   int    `json:"dataBits,omitempty"`
	StopBits   int    `json:"stopBits,omitempty"`
	Parity     string `json:"parity,omitempty"`

	// UI metadata (non-sensitive)
	Favorite         bool   `json:"favorite,omitempty"`
	OSHint           string `json:"osHint,omitempty"` // debian, ubuntu, centos, rocky, alpine, windows, linux
	CustomBackground string `json:"customBackground,omitempty"`
	LastConnectedAt  int64  `json:"lastConnectedAt,omitempty"`

	Notes     string `json:"notes,omitempty"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

// KnownHost stores a trusted SSH host public key fingerprint (TOFU).
type KnownHost struct {
	HostPort    string `json:"hostPort"`
	KeyType     string `json:"keyType"`
	Fingerprint string `json:"fingerprint"`
	TrustedAt   int64  `json:"trustedAt"`
}

// QuickCommand stores a reusable command snippet.
type QuickCommand struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Group     string `json:"group"`
	Command   string `json:"command"`
	AutoEnter bool   `json:"autoEnter"`
}

// TunnelRule describes an active SSH port forwarding tunnel.
type TunnelRule struct {
	ID         string `json:"id"`
	SessionID  string `json:"sessionId"`
	Name       string `json:"name"`
	Direction  string `json:"direction"` // "local" (-L) or "remote" (-R)
	LocalAddr  string `json:"localAddr"`
	RemoteAddr string `json:"remoteAddr"`
	Active     bool   `json:"active"`
	ActiveConn int    `json:"activeConn"`
}

// PanelOpacities controls per-region surface opacity independently of text/icon opacity.
type PanelOpacities struct {
	TitleBar  float64 `json:"titleBar"`
	NavRail   float64 `json:"navRail"`
	HostList  float64 `json:"hostList"`
	Monitor   float64 `json:"monitor"`
	Terminal  float64 `json:"terminal"`
	Sftp      float64 `json:"sftp"`
	StatusBar float64 `json:"statusBar"`
}

// AppearanceSettings stores theme, accent, 6-layer custom background, and terminal preferences.
type AppearanceSettings struct {
	Theme       string `json:"theme"`                 // "sakura", "native", "sage", "soft-dark", "system"
	AccentColor string `json:"accentColor,omitempty"` // Optional custom hex override

	// 6-layer custom background system
	BackgroundImage      string         `json:"backgroundImage"`      // Managed filename under backgrounds/
	BackgroundScope      string         `json:"backgroundScope"`      // "global", "terminal", "workspace"
	BackgroundFit        string         `json:"backgroundFit"`        // "cover", "contain", "repeat", "center", "corner"
	BackgroundPosition   string         `json:"backgroundPosition"`   // "center", "right bottom", "right center", "left top"
	BackgroundOpacity    float64        `json:"backgroundOpacity"`    // 0.0 ~ 1.0 image visibility
	BackgroundBrightness float64        `json:"backgroundBrightness"` // 0.4 ~ 1.5 image brightness
	BackgroundBlur       int            `json:"backgroundBlur"`       // 0 ~ 20 px
	BackgroundScale      float64        `json:"backgroundScale"`      // 0.5 ~ 1.8
	OverlayColor         string         `json:"overlayColor"`         // "" = follow theme veil, or custom hex
	BackgroundOverlay    float64        `json:"backgroundOverlay"`    // 0.0 ~ 0.95 veil opacity
	PanelOpacity         float64        `json:"panelOpacity"`         // Legacy master slider synced with PanelOpacities
	PanelOpacities       PanelOpacities `json:"panelOpacities"`

	// Typography & workspace preferences
	TerminalFontSize   int    `json:"terminalFontSize"`
	TerminalFontFamily string `json:"terminalFontFamily"`
	NavCompact         bool   `json:"navCompact"` // Icon-only narrow nav rail
}

// MCPSettings configures the built-in local MCP server for AI integration.
type MCPSettings struct {
	Enabled        bool   `json:"enabled"`
	Port           int    `json:"port"`
	AllowWriteExec bool   `json:"allowWriteExec"`
	AuthToken      string `json:"authToken"`
}

// AppSettings aggregates user settings.
type AppSettings struct {
	Appearance AppearanceSettings `json:"appearance"`
	MCP        MCPSettings        `json:"mcp"`
}

// ConnectRequest carries parameters to open a session.
type ConnectRequest struct {
	HostID         string `json:"hostId"`
	TempPassword   string `json:"tempPassword,omitempty"`
	TempPassphrase string `json:"tempPassphrase,omitempty"`
	Cols           int    `json:"cols"`
	Rows           int    `json:"rows"`
}

// SessionInfo describes an active session.
type SessionInfo struct {
	SessionID   string   `json:"sessionId"`
	HostID      string   `json:"hostId"`
	Title       string   `json:"title"`
	HostLabel   string   `json:"hostLabel"`
	Protocol    Protocol `json:"protocol"`
	Status      string   `json:"status"`
	ConnectedAt int64    `json:"connectedAt"`
}

// PromptItem is a single question in keyboard-interactive or credential challenge.
type PromptItem struct {
	Prompt string `json:"prompt"`
	Echo   bool   `json:"echo"`
}

// HostKeyPrompt describes an untrusted or changed SSH host key.
type HostKeyPrompt struct {
	HostPort            string `json:"hostPort"`
	KeyType             string `json:"keyType"`
	Fingerprint         string `json:"fingerprint"`
	PreviousFingerprint string `json:"previousFingerprint,omitempty"`
	IsChanged           bool   `json:"isChanged"`
}

// AuthChallenge is pushed to the frontend when interactive confirmation or secret input is required.
type AuthChallenge struct {
	ChallengeID string         `json:"challengeId"`
	SessionID   string         `json:"sessionId"`
	HostID      string         `json:"hostId"`
	HostName    string         `json:"hostName"`
	Kind        string         `json:"kind"`
	Title       string         `json:"title"`
	Instruction string         `json:"instruction"`
	Prompts     []PromptItem   `json:"prompts,omitempty"`
	HostKey     *HostKeyPrompt `json:"hostKey,omitempty"`
}

// AuthChallengeResponse is sent back by the frontend to resolve a pending AuthChallenge.
type AuthChallengeResponse struct {
	ChallengeID string   `json:"challengeId"`
	Approved    bool     `json:"approved"`
	Answers     []string `json:"answers,omitempty"`
	Remember    bool     `json:"remember,omitempty"`
}

// FileEntry describes a remote file or directory in SFTP.
type FileEntry struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	IsDir   bool   `json:"isDir"`
	Size    int64  `json:"size"`
	Mode    string `json:"mode"`
	PermOct string `json:"permOct"`
	ModTime int64  `json:"modTime"`
}

// DirListing is the response for SFTP directory browsing.
type DirListing struct {
	CurrentPath string      `json:"currentPath"`
	Entries     []FileEntry `json:"entries"`
}

// TextFilePayload returns remote UTF-8 text content along with its backend-computed SHA-256 digest.
type TextFilePayload struct {
	Content string `json:"content"`
	SHA256  string `json:"sha256"`
}

// TransferProgress describes upload/download progress.
type TransferProgress struct {
	TaskID      string  `json:"taskId"`
	SessionID   string  `json:"sessionId"`
	Direction   string  `json:"direction"`
	FileName    string  `json:"fileName"`
	RemotePath  string  `json:"remotePath"`
	LocalPath   string  `json:"localPath"`
	Transferred int64   `json:"transferred"`
	Total       int64   `json:"total"`
	Percent     float64 `json:"percent"`
	Status      string  `json:"status"`
	Error       string  `json:"error,omitempty"`
}

// DiskMetric describes a single mounted filesystem.
type DiskMetric struct {
	Mount   string  `json:"mount"`
	Total   uint64  `json:"total"`
	Used    uint64  `json:"used"`
	Percent float64 `json:"percent"`
}

// ProcessMetric describes a top CPU process.
type ProcessMetric struct {
	PID     string  `json:"pid"`
	Command string  `json:"command"`
	CPU     float64 `json:"cpu"`
	Mem     float64 `json:"mem"`
}

// ServerMetrics holds real-time Linux host metrics gathered over SSH.
type ServerMetrics struct {
	SessionID   string          `json:"sessionId"`
	Hostname    string          `json:"hostname"`
	OS          string          `json:"os"`
	Uptime      string          `json:"uptime"`
	LoadAvg     string          `json:"loadAvg"`
	CPUPercent  float64         `json:"cpuPercent"`
	MemTotal    uint64          `json:"memTotal"`
	MemUsed     uint64          `json:"memUsed"`
	MemPercent  float64         `json:"memPercent"`
	DiskTotal   uint64          `json:"diskTotal"`
	DiskUsed    uint64          `json:"diskUsed"`
	DiskPercent float64         `json:"diskPercent"`
	NetRxSpeed  float64         `json:"netRxSpeed"`
	NetTxSpeed  float64         `json:"netTxSpeed"`
	Disks       []DiskMetric    `json:"disks"`
	Processes   []ProcessMetric `json:"processes"`
	Timestamp   int64           `json:"timestamp"`
}

// MCPStatus reports the live state of the built-in MCP server.
type MCPStatus struct {
	Running        bool     `json:"running"`
	URL            string   `json:"url"`
	Port           int      `json:"port"`
	AllowWriteExec bool     `json:"allowWriteExec"`
	AuthToken      string   `json:"authToken"`
	RecentLogs     []string `json:"recentLogs"`
}

// DefaultPanelOpacities returns crisp surface opacities matching classic translucent panels with clear terminal.
func DefaultPanelOpacities() PanelOpacities {
	return PanelOpacities{
		TitleBar:  0.86,
		NavRail:   0.86,
		HostList:  0.80,
		Monitor:   0.80,
		Terminal:  0.0,
		Sftp:      0.78,
		StatusBar: 0.88,
	}
}

// DefaultSettings returns clean Light/Dark default settings.
func DefaultSettings(token string) AppSettings {
	return AppSettings{
		Appearance: AppearanceSettings{
			Theme:                "light",
			AccentColor:          "",
			BackgroundImage:      "",
			BackgroundScope:      "global",
			BackgroundFit:        "cover",
			BackgroundPosition:   "center",
			BackgroundOpacity:    1.0,
			BackgroundBrightness: 1.0,
			BackgroundBlur:       0,
			BackgroundScale:      1.0,
			OverlayColor:         "",
			BackgroundOverlay:    0.55,
			PanelOpacity:         0.78,
			PanelOpacities:       DefaultPanelOpacities(),
			TerminalFontSize:     14,
			TerminalFontFamily:   "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
			NavCompact:           false,
		},
		MCP: MCPSettings{
			Enabled:        false,
			Port:           18923,
			AllowWriteExec: false,
			AuthToken:      token,
		},
	}
}
