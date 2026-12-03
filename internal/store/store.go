package store

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"XinShell/internal/crypto"
	"XinShell/internal/model"

	"github.com/google/uuid"
)

type persistedHost struct {
	ID       string         `json:"id"`
	Name     string         `json:"name"`
	Group    string         `json:"group"`
	Protocol model.Protocol `json:"protocol"`

	Host       string `json:"host"`
	Port       int    `json:"port"`
	Username   string `json:"username"`
	JumpHostID string `json:"jumpHostId,omitempty"`

	AuthType               model.AuthType `json:"authType"`
	RememberPassword       bool           `json:"rememberPassword"`
	EncryptedPassword      string         `json:"encryptedPassword,omitempty"`
	PrivateKeyPath         string         `json:"privateKeyPath,omitempty"`
	EncryptedPrivateKey    string         `json:"encryptedPrivateKey,omitempty"`
	EncryptedPassphrase    string         `json:"encryptedPassphrase,omitempty"`

	RDPWidth      int  `json:"rdpWidth,omitempty"`
	RDPHeight     int  `json:"rdpHeight,omitempty"`
	RDPFullScreen bool `json:"rdpFullScreen,omitempty"`

	SerialPort string `json:"serialPort,omitempty"`
	BaudRate   int    `json:"baudRate,omitempty"`
	DataBits   int    `json:"dataBits,omitempty"`
	StopBits   int    `json:"stopBits,omitempty"`
	Parity     string `json:"parity,omitempty"`

	Favorite         bool   `json:"favorite,omitempty"`
	OSHint           string `json:"osHint,omitempty"`
	CustomBackground string `json:"customBackground,omitempty"`
	LastConnectedAt  int64  `json:"lastConnectedAt,omitempty"`

	Notes     string `json:"notes,omitempty"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

type persistedData struct {
	Version       int                  `json:"version"`
	Hosts         []persistedHost      `json:"hosts"`
	KnownHosts    []model.KnownHost    `json:"knownHosts"`
	QuickCommands []model.QuickCommand `json:"quickCommands"`
	Settings      model.AppSettings    `json:"settings"`
}

// HostSecrets contains decrypted credentials for internal backend use only.
type HostSecrets struct {
	Host              model.HostConfig
	Password          string
	PrivateKeyContent string
	Passphrase        string
}

// Store manages encrypted local persistence for XinShell.
type Store struct {
	mu       sync.RWMutex
	baseDir  string
	bgDir    string
	filePath string
	data     persistedData
}

func randomToken() string {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return uuid.NewString()
	}
	return hex.EncodeToString(b)
}

// New initializes the local store under %APPDATA%\XinShell (or portable ./data if present).
func New() (*Store, error) {
	baseDir := ""
	if exePath, err := os.Executable(); err == nil {
		portableDir := filepath.Join(filepath.Dir(exePath), "data")
		if info, statErr := os.Stat(portableDir); statErr == nil && info.IsDir() {
			baseDir = portableDir
		}
	}
	if baseDir == "" {
		cfgDir, err := os.UserConfigDir()
		if err != nil {
			return nil, fmt.Errorf("cannot resolve user config dir: %w", err)
		}
		baseDir = filepath.Join(cfgDir, "XinShell")
	}

	bgDir := filepath.Join(baseDir, "backgrounds")
	if err := os.MkdirAll(bgDir, 0o700); err != nil {
		return nil, fmt.Errorf("cannot create data directories: %w", err)
	}

	s := &Store{
		baseDir:  baseDir,
		bgDir:    bgDir,
		filePath: filepath.Join(baseDir, "config.json"),
	}
	if err := s.load(); err != nil {
		return nil, err
	}
	return s, nil
}

// BaseDir returns the configuration directory path.
func (s *Store) BaseDir() string {
	return s.baseDir
}

// BackgroundDir returns the directory storing user-selected background images.
func (s *Store) BackgroundDir() string {
	return s.bgDir
}

func (s *Store) load() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := os.ReadFile(s.filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			s.data = persistedData{
				Version:       1,
				Hosts:         []persistedHost{},
				KnownHosts:    []model.KnownHost{},
				QuickCommands: defaultQuickCommands(),
				Settings:      model.DefaultSettings(randomToken()),
			}
			return s.saveLocked()
		}
		return err
	}

	var d persistedData
	if err := json.Unmarshal(raw, &d); err != nil {
		return fmt.Errorf("failed to parse config.json: %w", err)
	}
	needsSave := false
	if d.Settings.MCP.Port == 0 {
		d.Settings.MCP.Port = 18923
		needsSave = true
	}
	if d.Settings.MCP.AuthToken == "" {
		d.Settings.MCP.AuthToken = randomToken()
		needsSave = true
	}
	// Migrate theme names to clean Light / Dark / System
	migratedFromMultiTheme := false
	switch d.Settings.Appearance.Theme {
	case "light", "dark", "system":
	case "soft-dark":
		d.Settings.Appearance.Theme = "dark"
		migratedFromMultiTheme = true
		needsSave = true
	case "sakura", "native", "sage":
		d.Settings.Appearance.Theme = "light"
		migratedFromMultiTheme = true
		needsSave = true
	default:
		d.Settings.Appearance.Theme = "light"
		needsSave = true
	}
	if migratedFromMultiTheme {
		// Restore crisp full-window background clarity instead of triple-washed-out paper defaults
		d.Settings.Appearance.BackgroundScope = "global"
		d.Settings.Appearance.BackgroundFit = "cover"
		d.Settings.Appearance.BackgroundPosition = "center"
		d.Settings.Appearance.BackgroundOpacity = 1.0
		d.Settings.Appearance.BackgroundOverlay = 0.55
		d.Settings.Appearance.PanelOpacity = 0.78
		d.Settings.Appearance.PanelOpacities = model.DefaultPanelOpacities()
	}
	if d.Settings.Appearance.BackgroundScope == "" {
		d.Settings.Appearance.BackgroundScope = "global"
	}
	if d.Settings.Appearance.BackgroundFit == "" {
		d.Settings.Appearance.BackgroundFit = "cover"
	}
	if d.Settings.Appearance.BackgroundPosition == "" {
		d.Settings.Appearance.BackgroundPosition = "center"
	}
	if d.Settings.Appearance.BackgroundOpacity == 0 {
		d.Settings.Appearance.BackgroundOpacity = 1.0
	}
	if d.Settings.Appearance.BackgroundBrightness == 0 {
		d.Settings.Appearance.BackgroundBrightness = 1.0
	}
	if d.Settings.Appearance.BackgroundScale == 0 {
		d.Settings.Appearance.BackgroundScale = 1.0
	}
	if d.Settings.Appearance.PanelOpacities.TitleBar == 0 && d.Settings.Appearance.PanelOpacities.Sftp == 0 {
		d.Settings.Appearance.PanelOpacities = model.DefaultPanelOpacities()
	}
	if d.Settings.Appearance.TerminalFontSize == 0 {
		d.Settings.Appearance.TerminalFontSize = 14
	}
	if d.Settings.Appearance.TerminalFontFamily == "" {
		d.Settings.Appearance.TerminalFontFamily = "'JetBrains Mono', 'Cascadia Code', Consolas, monospace"
	}
	if d.QuickCommands == nil {
		d.QuickCommands = defaultQuickCommands()
	}
	s.data = d
	if needsSave {
		return s.saveLocked()
	}
	return nil
}

func defaultQuickCommands() []model.QuickCommand {
	return []model.QuickCommand{
		{ID: "qc-sys-disk", Name: "查看磁盘空间", Group: "常用排查", Command: "df -h", AutoEnter: true},
		{ID: "qc-sys-mem", Name: "查看内存占用", Group: "常用排查", Command: "free -h", AutoEnter: true},
		{ID: "qc-sys-ports", Name: "查看监听端口", Group: "常用排查", Command: "ss -tulpn", AutoEnter: true},
		{ID: "qc-docker-ps", Name: "Docker 容器列表", Group: "Docker", Command: "docker ps -a", AutoEnter: true},
	}
}

func (s *Store) saveDataLocked(candidate persistedData) error {
	raw, err := json.MarshalIndent(candidate, "", "  ")
	if err != nil {
		return err
	}
	tmpPath := fmt.Sprintf("%s.%d.%s.tmp", s.filePath, os.Getpid(), uuid.NewString()[:8])
	if err := os.WriteFile(tmpPath, raw, 0o600); err != nil {
		return err
	}
	if err := crypto.ReplaceFileAtomic(tmpPath, s.filePath); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	s.data = candidate
	return nil
}

func (s *Store) saveLocked() error {
	return s.saveDataLocked(s.data)
}

func clonePersistedData(src persistedData) persistedData {
	dst := src
	dst.Hosts = make([]persistedHost, len(src.Hosts))
	copy(dst.Hosts, src.Hosts)
	dst.KnownHosts = make([]model.KnownHost, len(src.KnownHosts))
	copy(dst.KnownHosts, src.KnownHosts)
	dst.QuickCommands = make([]model.QuickCommand, len(src.QuickCommands))
	copy(dst.QuickCommands, src.QuickCommands)
	return dst
}

func toPublicHost(p persistedHost) model.HostConfig {
	return model.HostConfig{
		ID:                 p.ID,
		Name:               p.Name,
		Group:              p.Group,
		Protocol:           p.Protocol,
		Host:               p.Host,
		Port:               p.Port,
		Username:           p.Username,
		JumpHostID:         p.JumpHostID,
		AuthType:           p.AuthType,
		RememberPassword:   p.RememberPassword,
		HasSavedPassword:   p.EncryptedPassword != "",
		PrivateKeyPath:     p.PrivateKeyPath,
		HasSavedPrivateKey: p.EncryptedPrivateKey != "",
		HasSavedPassphrase: p.EncryptedPassphrase != "",
		RDPWidth:           p.RDPWidth,
		RDPHeight:          p.RDPHeight,
		RDPFullScreen:      p.RDPFullScreen,
		SerialPort:         p.SerialPort,
		BaudRate:           p.BaudRate,
		DataBits:           p.DataBits,
		StopBits:           p.StopBits,
		Parity:             p.Parity,
		Favorite:           p.Favorite,
		OSHint:             p.OSHint,
		CustomBackground:   p.CustomBackground,
		LastConnectedAt:    p.LastConnectedAt,
		Notes:              p.Notes,
		CreatedAt:          p.CreatedAt,
		UpdatedAt:          p.UpdatedAt,
	}
}

// ListHosts returns all saved hosts with secrets stripped.
func (s *Store) ListHosts() []model.HostConfig {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make([]model.HostConfig, 0, len(s.data.Hosts))
	for _, h := range s.data.Hosts {
		out = append(out, toPublicHost(h))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Group != out[j].Group {
			return out[i].Group < out[j].Group
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// HostIdentityChanged reports whether two host configs refer to a different target identity
// (protocol, host, port, or username). Shared by SaveHost and TestHost so credentials never leak across targets.
func HostIdentityChanged(existing, candidate model.HostConfig) bool {
	normProto := func(p model.Protocol) model.Protocol {
		if p == "" {
			return model.ProtocolSSH
		}
		return p
	}
	normPort := func(p model.Protocol, port int) int {
		if port > 0 {
			return port
		}
		if p == model.ProtocolRDP {
			return 3389
		}
		if p == model.ProtocolSerial {
			return 0
		}
		return 22
	}
	normUser := func(p model.Protocol, u string) string {
		u = strings.TrimSpace(u)
		if u == "" && p == model.ProtocolSSH {
			return "root"
		}
		return u
	}

	ep := normProto(existing.Protocol)
	cp := normProto(candidate.Protocol)
	if ep != cp {
		return true
	}
	if strings.TrimSpace(existing.Host) != strings.TrimSpace(candidate.Host) {
		return true
	}
	if normPort(ep, existing.Port) != normPort(cp, candidate.Port) {
		return true
	}
	if normUser(ep, existing.Username) != normUser(cp, candidate.Username) {
		return true
	}
	return false
}

// SaveHost creates or updates a host configuration, encrypting secrets with DPAPI.
func (s *Store) SaveHost(in model.HostConfig) (model.HostConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().Unix()
	if in.Protocol == "" {
		in.Protocol = model.ProtocolSSH
	}
	if in.Group == "" {
		in.Group = "默认分组"
	}
	if in.Protocol == model.ProtocolSSH && in.Port == 0 {
		in.Port = 22
	}
	if in.Protocol == model.ProtocolRDP && in.Port == 0 {
		in.Port = 3389
	}
	if in.Protocol == model.ProtocolSerial {
		if in.BaudRate == 0 {
			in.BaudRate = 115200
		}
		if in.DataBits == 0 {
			in.DataBits = 8
		}
		if in.StopBits == 0 {
			in.StopBits = 1
		}
		if in.Parity == "" {
			in.Parity = "none"
		}
	}
	if in.Protocol != model.ProtocolSSH && in.Protocol != model.ProtocolRDP && in.Protocol != model.ProtocolSerial {
		return model.HostConfig{}, fmt.Errorf("不支持的协议类型: %s", in.Protocol)
	}
	if in.Protocol != model.ProtocolSerial {
		if strings.TrimSpace(in.Host) == "" {
			return model.HostConfig{}, errors.New("主机地址不能为空")
		}
		if in.Port < 1 || in.Port > 65535 {
			return model.HostConfig{}, fmt.Errorf("端口必须在 1-65535 之间（当前: %d）", in.Port)
		}
	} else {
		if strings.TrimSpace(in.SerialPort) == "" {
			return model.HostConfig{}, errors.New("串口号不能为空")
		}
	}
	if in.AuthType != model.AuthPassword && in.AuthType != model.AuthPrivateKey && in.AuthType != model.AuthKeyboardInteractive {
		in.AuthType = model.AuthPassword
	}
	if strings.TrimSpace(in.Name) == "" {
		if in.Protocol == model.ProtocolSerial {
			in.Name = in.SerialPort
		} else {
			in.Name = in.Host
		}
	}

	var existing *persistedHost
	existingIdx := -1
	if in.ID != "" {
		for i := range s.data.Hosts {
			if s.data.Hosts[i].ID == in.ID {
				existing = &s.data.Hosts[i]
				existingIdx = i
				break
			}
		}
	}
	if in.ID == "" {
		in.ID = uuid.NewString()
	}

	rec := persistedHost{
		ID:               in.ID,
		Name:             strings.TrimSpace(in.Name),
		Group:            strings.TrimSpace(in.Group),
		Protocol:         in.Protocol,
		Host:             strings.TrimSpace(in.Host),
		Port:             in.Port,
		Username:         strings.TrimSpace(in.Username),
		JumpHostID:       strings.TrimSpace(in.JumpHostID),
		AuthType:         in.AuthType,
		RememberPassword: in.RememberPassword,
		PrivateKeyPath:   strings.TrimSpace(in.PrivateKeyPath),
		RDPWidth:         in.RDPWidth,
		RDPHeight:        in.RDPHeight,
		RDPFullScreen:    in.RDPFullScreen,
		SerialPort:       strings.TrimSpace(in.SerialPort),
		BaudRate:         in.BaudRate,
		DataBits:         in.DataBits,
		StopBits:         in.StopBits,
		Parity:           in.Parity,
		Favorite:         in.Favorite,
		OSHint:           strings.TrimSpace(in.OSHint),
		CustomBackground: strings.TrimSpace(in.CustomBackground),
		LastConnectedAt:  in.LastConnectedAt,
		Notes:            in.Notes,
		CreatedAt:        now,
		UpdatedAt:        now,
	}
	if existing != nil {
		rec.CreatedAt = existing.CreatedAt
		if rec.LastConnectedAt == 0 {
			rec.LastConnectedAt = existing.LastConnectedAt
		}
		if rec.OSHint == "" {
			rec.OSHint = existing.OSHint
		}
		identityChanged := HostIdentityChanged(toPublicHost(*existing), toPublicHost(rec))
		if !identityChanged {
			rec.EncryptedPassword = existing.EncryptedPassword
			rec.EncryptedPrivateKey = existing.EncryptedPrivateKey
			rec.EncryptedPassphrase = existing.EncryptedPassphrase
		}
	}

	// Password secret handling
	if !in.RememberPassword {
		rec.EncryptedPassword = ""
	} else if in.Password != "" {
		enc, err := crypto.EncryptString(in.Password)
		if err != nil {
			return model.HostConfig{}, err
		}
		rec.EncryptedPassword = enc
	}

	// Private key content handling
	if in.PrivateKeyContent != "" {
		enc, err := crypto.EncryptString(in.PrivateKeyContent)
		if err != nil {
			return model.HostConfig{}, err
		}
		rec.EncryptedPrivateKey = enc
	} else if in.PrivateKeyPath != "" && existing != nil && existing.PrivateKeyPath != in.PrivateKeyPath {
		// Switched to file path, clear old pasted key
		rec.EncryptedPrivateKey = ""
	}

	// Passphrase handling
	if !in.RememberPassword {
		rec.EncryptedPassphrase = ""
	} else if in.Passphrase != "" {
		enc, err := crypto.EncryptString(in.Passphrase)
		if err != nil {
			return model.HostConfig{}, err
		}
		rec.EncryptedPassphrase = enc
	}

	next := clonePersistedData(s.data)
	if existingIdx >= 0 {
		next.Hosts[existingIdx] = rec
	} else {
		next.Hosts = append(next.Hosts, rec)
	}
	// If changing an existing host's protocol away from SSH, refuse when downstream hosts still use it as a jump host.
	if existing != nil && rec.Protocol != model.ProtocolSSH {
		var dependents []string
		for _, h := range s.data.Hosts {
			if h.ID != rec.ID && h.JumpHostID == rec.ID {
				dependents = append(dependents, h.Name)
			}
		}
		if len(dependents) > 0 {
			sort.Strings(dependents)
			return model.HostConfig{}, fmt.Errorf("无法更改协议：主机 [%s] 正在使用它作为 SSH 跳板机，请先修改或解绑它们的跳板机配置", strings.Join(dependents, "、"))
		}
	}
	// Validate jump-host referential integrity (must exist, be SSH, and contain no cycles) before saving.
	if rec.JumpHostID != "" {
		if rec.Protocol != model.ProtocolSSH {
			return model.HostConfig{}, errors.New("仅 SSH 主机支持配置跳板机")
		}
		if rec.JumpHostID == rec.ID {
			return model.HostConfig{}, errors.New("跳板机不能指向主机自身")
		}
		byID := make(map[string]persistedHost, len(next.Hosts))
		for _, h := range next.Hosts {
			byID[h.ID] = h
		}
		visited := map[string]bool{rec.ID: true}
		cur := rec.JumpHostID
		for cur != "" {
			if visited[cur] {
				return model.HostConfig{}, errors.New("检测到跳板机循环引用，请检查跳板机链路")
			}
			visited[cur] = true
			jh, ok := byID[cur]
			if !ok {
				return model.HostConfig{}, errors.New("所选跳板机不存在或已被删除")
			}
			if jh.Protocol != model.ProtocolSSH {
				return model.HostConfig{}, fmt.Errorf("所选跳板机 [%s] 不是 SSH 主机", jh.Name)
			}
			cur = jh.JumpHostID
		}
	}
	if err := s.saveDataLocked(next); err != nil {
		return model.HostConfig{}, err
	}
	return toPublicHost(rec), nil
}

// UpdateHostSecret saves a password or passphrase after interactive login when user chooses "Remember".
func (s *Store) UpdateHostSecret(hostID, kind, secret string) error {
	if secret == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	next := clonePersistedData(s.data)
	for i := range next.Hosts {
		if next.Hosts[i].ID == hostID {
			enc, err := crypto.EncryptString(secret)
			if err != nil {
				return err
			}
			next.Hosts[i].RememberPassword = true
			if kind == "passphrase" {
				next.Hosts[i].EncryptedPassphrase = enc
			} else {
				next.Hosts[i].EncryptedPassword = enc
			}
			next.Hosts[i].UpdatedAt = time.Now().Unix()
			return s.saveDataLocked(next)
		}
	}
	return errors.New("host not found")
}

// DeleteHost removes a host by ID, refusing deletion if other hosts still reference it as a jump host.
func (s *Store) DeleteHost(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	var dependents []string
	for _, h := range s.data.Hosts {
		if h.ID != id && h.JumpHostID == id {
			dependents = append(dependents, h.Name)
		}
	}
	if len(dependents) > 0 {
		sort.Strings(dependents)
		return fmt.Errorf("无法删除：主机 [%s] 正在使用它作为跳板机，请先修改或解绑它们的跳板机配置", strings.Join(dependents, "、"))
	}

	next := clonePersistedData(s.data)
	for i := range next.Hosts {
		if next.Hosts[i].ID == id {
			next.Hosts = append(next.Hosts[:i], next.Hosts[i+1:]...)
			return s.saveDataLocked(next)
		}
	}
	return nil
}

// ToggleFavorite toggles a host's favorite flag without touching secrets.
func (s *Store) ToggleFavorite(id string) (model.HostConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := clonePersistedData(s.data)
	for i := range next.Hosts {
		if next.Hosts[i].ID == id {
			next.Hosts[i].Favorite = !next.Hosts[i].Favorite
			next.Hosts[i].UpdatedAt = time.Now().Unix()
			if err := s.saveDataLocked(next); err != nil {
				return model.HostConfig{}, err
			}
			return toPublicHost(next.Hosts[i]), nil
		}
	}
	return model.HostConfig{}, errors.New("host not found")
}

// TouchHostConnected records last connected timestamp and optional detected OS hint.
func (s *Store) TouchHostConnected(id, osHint string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := clonePersistedData(s.data)
	for i := range next.Hosts {
		if next.Hosts[i].ID == id {
			next.Hosts[i].LastConnectedAt = time.Now().Unix()
			if osHint != "" {
				next.Hosts[i].OSHint = osHint
			}
			_ = s.saveDataLocked(next)
			return
		}
	}
}

// UpdateHostOSHint persists a newly detected OS hint ONLY when it actually changes,
// without touching LastConnectedAt or rewriting config.json on every monitor poll.
func (s *Store) UpdateHostOSHint(id, osHint string) {
	if id == "" || osHint == "" {
		return
	}
	s.mu.RLock()
	unchanged := true
	for i := range s.data.Hosts {
		if s.data.Hosts[i].ID == id {
			unchanged = s.data.Hosts[i].OSHint == osHint
			break
		}
	}
	s.mu.RUnlock()
	if unchanged {
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	next := clonePersistedData(s.data)
	for i := range next.Hosts {
		if next.Hosts[i].ID == id {
			if next.Hosts[i].OSHint == osHint {
				return
			}
			next.Hosts[i].OSHint = osHint
			_ = s.saveDataLocked(next)
			return
		}
	}
}

// ExportHostsJSON returns sanitized host configurations (no passwords or keys) for backup/migration.
func (s *Store) ExportHostsJSON() (string, error) {
	hosts := s.ListHosts()
	raw, err := json.MarshalIndent(hosts, "", "  ")
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// ImportHostsJSON validates the entire batch, remaps internal JumpHostID references to fresh IDs,
// and commits atomically without silent partial skips or broken bastion references.
func (s *Store) ImportHostsJSON(payload string) (int, error) {
	var incoming []model.HostConfig
	if err := json.Unmarshal([]byte(payload), &incoming); err != nil {
		return 0, fmt.Errorf("无效的 JSON 主机配置: %w", err)
	}
	if len(incoming) == 0 {
		return 0, errors.New("导入文件中没有主机记录")
	}

	now := time.Now().Unix()
	idMap := make(map[string]string, len(incoming))
	prepared := make([]persistedHost, 0, len(incoming))

	// Phase 1: Validate every entry and assign fresh UUIDs, recording oldID -> newID.
	for idx, h := range incoming {
		oldID := strings.TrimSpace(h.ID)
		if h.Protocol == "" {
			h.Protocol = model.ProtocolSSH
		}
		if h.Protocol != model.ProtocolSSH && h.Protocol != model.ProtocolRDP && h.Protocol != model.ProtocolSerial {
			return 0, fmt.Errorf("第 %d 条记录协议无效: %s", idx+1, h.Protocol)
		}
		if h.Protocol == model.ProtocolSSH && h.Port == 0 {
			h.Port = 22
		}
		if h.Protocol == model.ProtocolRDP && h.Port == 0 {
			h.Port = 3389
		}
		if h.Protocol == model.ProtocolSerial {
			if strings.TrimSpace(h.SerialPort) == "" {
				return 0, fmt.Errorf("第 %d 条串口记录缺少串口号", idx+1)
			}
			if h.BaudRate == 0 {
				h.BaudRate = 115200
			}
			if h.DataBits == 0 {
				h.DataBits = 8
			}
			if h.StopBits == 0 {
				h.StopBits = 1
			}
			if h.Parity == "" {
				h.Parity = "none"
			}
		} else {
			if strings.TrimSpace(h.Host) == "" {
				return 0, fmt.Errorf("第 %d 条主机记录 [%s] 缺少主机地址", idx+1, h.Name)
			}
			if h.Port < 1 || h.Port > 65535 {
				return 0, fmt.Errorf("第 %d 条主机记录 [%s] 端口无效: %d", idx+1, h.Name, h.Port)
			}
		}
		if h.AuthType != model.AuthPassword && h.AuthType != model.AuthPrivateKey && h.AuthType != model.AuthKeyboardInteractive {
			h.AuthType = model.AuthPassword
		}
		if strings.TrimSpace(h.Group) == "" {
			h.Group = "默认分组"
		}
		if strings.TrimSpace(h.Name) == "" {
			if h.Protocol == model.ProtocolSerial {
				h.Name = strings.TrimSpace(h.SerialPort)
			} else {
				h.Name = strings.TrimSpace(h.Host)
			}
		}

		newID := uuid.NewString()
		if oldID != "" {
			if _, dup := idMap[oldID]; dup {
				return 0, fmt.Errorf("导入文件中存在重复的主机 ID: %s", oldID)
			}
			idMap[oldID] = newID
		}

		prepared = append(prepared, persistedHost{
			ID:               newID,
			Name:             strings.TrimSpace(h.Name),
			Group:            strings.TrimSpace(h.Group),
			Protocol:         h.Protocol,
			Host:             strings.TrimSpace(h.Host),
			Port:             h.Port,
			Username:         strings.TrimSpace(h.Username),
			JumpHostID:       strings.TrimSpace(h.JumpHostID),
			AuthType:         h.AuthType,
			RememberPassword: h.RememberPassword,
			PrivateKeyPath:   strings.TrimSpace(h.PrivateKeyPath),
			RDPWidth:         h.RDPWidth,
			RDPHeight:        h.RDPHeight,
			RDPFullScreen:    h.RDPFullScreen,
			SerialPort:       strings.TrimSpace(h.SerialPort),
			BaudRate:         h.BaudRate,
			DataBits:         h.DataBits,
			StopBits:         h.StopBits,
			Parity:           h.Parity,
			Favorite:         h.Favorite,
			OSHint:           strings.TrimSpace(h.OSHint),
			CustomBackground: strings.TrimSpace(h.CustomBackground),
			Notes:            strings.TrimSpace(h.Notes),
			CreatedAt:        now,
			UpdatedAt:        now,
		})
	}

	// Phase 2: Remap JumpHostID references strictly within the imported batch and reject broken or cyclic references.
	byNewID := make(map[string]persistedHost, len(prepared))
	for i := range prepared {
		if prepared[i].JumpHostID != "" {
			mapped, ok := idMap[prepared[i].JumpHostID]
			if !ok {
				return 0, fmt.Errorf("第 %d 条主机 [%s] 引用的跳板机 (%s) 不在导入文件中，无法重建跳板关系", i+1, prepared[i].Name, prepared[i].JumpHostID)
			}
			if mapped == prepared[i].ID {
				return 0, fmt.Errorf("第 %d 条主机 [%s] 的跳板机不能指向自身", i+1, prepared[i].Name)
			}
			prepared[i].JumpHostID = mapped
		}
		byNewID[prepared[i].ID] = prepared[i]
	}
	for i := range prepared {
		visited := map[string]bool{prepared[i].ID: true}
		cur := prepared[i].JumpHostID
		for cur != "" {
			if visited[cur] {
				return 0, fmt.Errorf("第 %d 条主机 [%s] 的跳板机配置存在循环引用", i+1, prepared[i].Name)
			}
			visited[cur] = true
			jumpHost := byNewID[cur]
			if jumpHost.Protocol != model.ProtocolSSH {
				return 0, fmt.Errorf("第 %d 条主机 [%s] 引用的跳板机 [%s] 不是 SSH 主机", i+1, prepared[i].Name, jumpHost.Name)
			}
			cur = jumpHost.JumpHostID
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	next := clonePersistedData(s.data)
	next.Hosts = append(next.Hosts, prepared...)
	if err := s.saveDataLocked(next); err != nil {
		return 0, err
	}
	return len(prepared), nil
}

// GetHostSecrets returns a host and its decrypted credentials for internal connection logic.
func (s *Store) GetHostSecrets(id string) (*HostSecrets, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	for _, h := range s.data.Hosts {
		if h.ID == id {
			var pwd, pk, pp string
			var err error
			if h.Protocol != model.ProtocolSerial {
				if h.EncryptedPassword != "" {
					pwd, err = crypto.DecryptString(h.EncryptedPassword)
					if err != nil && (h.Protocol == model.ProtocolRDP || h.AuthType == model.AuthPassword) {
						return nil, fmt.Errorf("解密已存密码失败（若更换过 Windows 用户请重新编辑保存密码）: %w", err)
					}
				}
				if h.Protocol == model.ProtocolSSH && h.AuthType == model.AuthPrivateKey {
					if h.EncryptedPrivateKey != "" {
						pk, err = crypto.DecryptString(h.EncryptedPrivateKey)
						if err != nil {
							return nil, fmt.Errorf("解密已存私钥失败（请重新导入私钥）: %w", err)
						}
					}
					if h.EncryptedPassphrase != "" {
						pp, err = crypto.DecryptString(h.EncryptedPassphrase)
						if err != nil {
							return nil, fmt.Errorf("解密私钥密码短语失败（请重新输入）: %w", err)
						}
					}
				}
			}
			return &HostSecrets{
				Host:              toPublicHost(h),
				Password:          pwd,
				PrivateKeyContent: pk,
				Passphrase:        pp,
			}, nil
		}
	}
	return nil, errors.New("host not found")
}

// GetKnownHost looks up a trusted host key fingerprint.
func (s *Store) GetKnownHost(hostPort string) (model.KnownHost, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	for _, kh := range s.data.KnownHosts {
		if kh.HostPort == hostPort {
			return kh, true
		}
	}
	return model.KnownHost{}, false
}

// ListKnownHosts returns all trusted host fingerprints.
func (s *Store) ListKnownHosts() []model.KnownHost {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make([]model.KnownHost, len(s.data.KnownHosts))
	copy(out, s.data.KnownHosts)
	return out
}

// TrustKnownHost stores or updates a trusted SSH host key fingerprint atomically.
func (s *Store) TrustKnownHost(hostPort, keyType, fingerprint string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := clonePersistedData(s.data)
	now := time.Now().Unix()
	updated := false
	for i := range next.KnownHosts {
		if next.KnownHosts[i].HostPort == hostPort {
			next.KnownHosts[i].KeyType = keyType
			next.KnownHosts[i].Fingerprint = fingerprint
			next.KnownHosts[i].TrustedAt = now
			updated = true
			break
		}
	}
	if !updated {
		next.KnownHosts = append(next.KnownHosts, model.KnownHost{
			HostPort:    hostPort,
			KeyType:     keyType,
			Fingerprint: fingerprint,
			TrustedAt:   now,
		})
	}
	return s.saveDataLocked(next)
}

// RemoveKnownHost deletes a saved fingerprint.
func (s *Store) RemoveKnownHost(hostPort string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := clonePersistedData(s.data)
	for i := range next.KnownHosts {
		if next.KnownHosts[i].HostPort == hostPort {
			next.KnownHosts = append(next.KnownHosts[:i], next.KnownHosts[i+1:]...)
			return s.saveDataLocked(next)
		}
	}
	return nil
}

// GetSettings returns current app settings.
func (s *Store) GetSettings() model.AppSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data.Settings
}

func clampUnit(v, minV, maxV float64) float64 {
	if v < minV {
		return minV
	}
	if v > maxV {
		return maxV
	}
	return v
}

// SaveAppearance updates visual theme, 6-layer background parameters, and panel opacities.
func (s *Store) SaveAppearance(a model.AppearanceSettings) (model.AppearanceSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch a.Theme {
	case "light", "dark", "system":
	case "soft-dark":
		a.Theme = "dark"
	default:
		a.Theme = "light"
	}
	switch a.BackgroundScope {
	case "global", "terminal", "workspace":
	default:
		a.BackgroundScope = "global"
	}
	switch a.BackgroundFit {
	case "cover", "contain", "repeat", "center", "corner":
	default:
		a.BackgroundFit = "cover"
	}
	if a.BackgroundPosition == "" {
		a.BackgroundPosition = "center"
	}
	a.BackgroundOpacity = clampUnit(a.BackgroundOpacity, 0, 1)
	a.BackgroundBrightness = clampUnit(a.BackgroundBrightness, 0.4, 1.5)
	a.BackgroundScale = clampUnit(a.BackgroundScale, 0.5, 1.8)
	a.BackgroundOverlay = clampUnit(a.BackgroundOverlay, 0, 0.95)
	if a.BackgroundBlur < 0 {
		a.BackgroundBlur = 0
	}
	if a.BackgroundBlur > 20 {
		a.BackgroundBlur = 20
	}
	a.PanelOpacity = clampUnit(a.PanelOpacity, 0, 1)
	a.PanelOpacities.TitleBar = clampUnit(a.PanelOpacities.TitleBar, 0, 1)
	a.PanelOpacities.NavRail = clampUnit(a.PanelOpacities.NavRail, 0, 1)
	a.PanelOpacities.HostList = clampUnit(a.PanelOpacities.HostList, 0, 1)
	a.PanelOpacities.Monitor = clampUnit(a.PanelOpacities.Monitor, 0, 1)
	a.PanelOpacities.Terminal = clampUnit(a.PanelOpacities.Terminal, 0, 1)
	a.PanelOpacities.Sftp = clampUnit(a.PanelOpacities.Sftp, 0, 1)
	a.PanelOpacities.StatusBar = clampUnit(a.PanelOpacities.StatusBar, 0, 1)

	if a.TerminalFontSize < 10 {
		a.TerminalFontSize = 10
	}
	if a.TerminalFontSize > 28 {
		a.TerminalFontSize = 28
	}
	if a.TerminalFontFamily == "" {
		a.TerminalFontFamily = "'JetBrains Mono', 'Cascadia Code', Consolas, monospace"
	}

	next := clonePersistedData(s.data)
	a.BackgroundImage = next.Settings.Appearance.BackgroundImage
	next.Settings.Appearance = a
	if err := s.saveDataLocked(next); err != nil {
		return model.AppearanceSettings{}, err
	}
	return a, nil
}

// ImportBackgroundImage copies a user-selected image (<= 15MB) into the local backgrounds directory and activates it.
func (s *Store) ImportBackgroundImage(srcPath string) (string, error) {
	ext := strings.ToLower(filepath.Ext(srcPath))
	switch ext {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp":
	default:
		return "", fmt.Errorf("不支持的图片格式: %s", ext)
	}
	info, err := os.Stat(srcPath)
	if err != nil {
		return "", err
	}
	if info.Size() > 15*1024*1024 {
		return "", errors.New("背景图片超过 15 MB 上限，请选择更轻量的图片")
	}

	src, err := os.Open(srcPath)
	if err != nil {
		return "", err
	}
	defer src.Close()

	fileName := fmt.Sprintf("bg-%d%s", time.Now().UnixNano(), ext)
	dstPath := filepath.Join(s.bgDir, fileName)
	dst, err := os.Create(dstPath)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(dst, io.LimitReader(src, 15*1024*1024+1)); err != nil {
		dst.Close()
		_ = os.Remove(dstPath)
		return "", err
	}
	if err := dst.Close(); err != nil {
		_ = os.Remove(dstPath)
		return "", err
	}

	s.mu.Lock()
	next := clonePersistedData(s.data)
	oldFile := next.Settings.Appearance.BackgroundImage
	next.Settings.Appearance.BackgroundImage = fileName
	err = s.saveDataLocked(next)
	s.mu.Unlock()
	if err != nil {
		_ = os.Remove(dstPath)
		return "", err
	}

	if oldFile != "" && oldFile != fileName {
		_ = os.Remove(filepath.Join(s.bgDir, filepath.Base(oldFile)))
	}
	return fileName, nil
}

// ClearBackgroundImage removes the active custom background image.
func (s *Store) ClearBackgroundImage() error {
	s.mu.Lock()
	next := clonePersistedData(s.data)
	oldFile := next.Settings.Appearance.BackgroundImage
	next.Settings.Appearance.BackgroundImage = ""
	err := s.saveDataLocked(next)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	if oldFile != "" {
		_ = os.Remove(filepath.Join(s.bgDir, filepath.Base(oldFile)))
	}
	return nil
}

// SaveMCPSettings persists MCP server preferences.
func (s *Store) SaveMCPSettings(m model.MCPSettings) (model.MCPSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if m.Port < 1024 || m.Port > 65535 {
		m.Port = 18923
	}
	if strings.TrimSpace(m.AuthToken) == "" {
		m.AuthToken = randomToken()
	}
	next := clonePersistedData(s.data)
	next.Settings.MCP = m
	if err := s.saveDataLocked(next); err != nil {
		return model.MCPSettings{}, err
	}
	return m, nil
}

// ListQuickCommands returns saved quick commands.
func (s *Store) ListQuickCommands() []model.QuickCommand {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]model.QuickCommand, len(s.data.QuickCommands))
	copy(out, s.data.QuickCommands)
	return out
}

// SaveQuickCommand creates or updates a quick command.
func (s *Store) SaveQuickCommand(qc model.QuickCommand) (model.QuickCommand, error) {
	qc.Name = strings.TrimSpace(qc.Name)
	qc.Command = strings.TrimSpace(qc.Command)
	if qc.Name == "" || qc.Command == "" {
		return model.QuickCommand{}, errors.New("命令名称和命令内容不能为空")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if qc.ID == "" {
		qc.ID = uuid.NewString()
	}
	if qc.Group == "" {
		qc.Group = "常用"
	}
	next := clonePersistedData(s.data)
	found := false
	for i := range next.QuickCommands {
		if next.QuickCommands[i].ID == qc.ID {
			next.QuickCommands[i] = qc
			found = true
			break
		}
	}
	if !found {
		next.QuickCommands = append(next.QuickCommands, qc)
	}
	if err := s.saveDataLocked(next); err != nil {
		return model.QuickCommand{}, err
	}
	return qc, nil
}

// DeleteQuickCommand removes a quick command by ID.
func (s *Store) DeleteQuickCommand(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := clonePersistedData(s.data)
	for i := range next.QuickCommands {
		if next.QuickCommands[i].ID == id {
			next.QuickCommands = append(next.QuickCommands[:i], next.QuickCommands[i+1:]...)
			return s.saveDataLocked(next)
		}
	}
	return nil
}
