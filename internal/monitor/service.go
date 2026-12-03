package monitor

import (
	"errors"
	"fmt"
	"io"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"XinShell/internal/model"
	"XinShell/internal/session"

	"golang.org/x/crypto/ssh"
)

type cpuSample struct {
	idle  uint64
	total uint64
}

type netSample struct {
	rx uint64
	tx uint64
	ts time.Time
}

type sessionState struct {
	prevCPU  *cpuSample
	prevNet  *netSample
	latest   *model.ServerMetrics
	inFlight bool
	stalled  bool
}

// Service gathers lightweight agentless Linux metrics over the active SSH connection.
type Service struct {
	mu      sync.Mutex
	states  map[string]*sessionState
	manager *session.Manager
}

// NewService creates a server monitoring collector.
func NewService(mgr *session.Manager) *Service {
	return &Service{
		states:  make(map[string]*sessionState),
		manager: mgr,
	}
}

// Cleanup drops cached samples when a session closes.
func (s *Service) Cleanup(sessionID string) {
	s.mu.Lock()
	delete(s.states, sessionID)
	s.mu.Unlock()
}

// GetLatest returns the last cached metrics for a session if available.
func (s *Service) GetLatest(sessionID string) (*model.ServerMetrics, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, ok := s.states[sessionID]
	if !ok || st.latest == nil {
		return nil, false
	}
	cp := *st.latest
	return &cp, true
}

const collectScript = `
echo "===HOST==="
hostname 2>/dev/null || echo unknown
echo "===OS==="
(grep -m1 PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d '"') || uname -sr
echo "===UPTIME==="
cat /proc/uptime 2>/dev/null
echo "===LOAD==="
cat /proc/loadavg 2>/dev/null
echo "===CPU==="
head -n 1 /proc/stat 2>/dev/null
echo "===MEM==="
grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo 2>/dev/null
echo "===NET==="
cat /proc/net/dev 2>/dev/null
echo "===DISK==="
df -B1 -P 2>/dev/null | tail -n +2
echo "===PROC==="
ps -eo pid,comm,%cpu,%mem --sort=-%cpu 2>/dev/null | awk 'NR>1 && $2!="ps" && $2!="awk" {print; c++; if(c>=8) exit}'
`

// Collect runs a single aggregated read-only shell command over SSH with single-flight guard,
// active SSH session cancellation on timeout, and bounded memory.
func (s *Service) Collect(sessionID string) (model.ServerMetrics, error) {
	client, err := s.manager.GetSSHClient(sessionID)
	if err != nil {
		return model.ServerMetrics{}, err
	}

	// Single-flight per session: prevent overlapping slow polls from piling up SSH channels.
	s.mu.Lock()
	st, ok := s.states[sessionID]
	if !ok {
		st = &sessionState{}
		s.states[sessionID] = st
	}
	if st.inFlight {
		isStalled := st.stalled
		s.mu.Unlock()
		if isStalled {
			return model.ServerMetrics{}, errors.New("监控 SSH 通道响应停滞，连接可能已断开，建议重连该会话")
		}
		return model.ServerMetrics{}, errors.New("上一轮监控采集仍在进行中")
	}
	st.inFlight = true
	st.stalled = false
	s.mu.Unlock()

	releaseInFlight := func() {
		s.mu.Lock()
		if cur, exists := s.states[sessionID]; exists {
			cur.inFlight = false
			cur.stalled = false
		}
		s.mu.Unlock()
	}

	type runRes struct {
		out string
		err error
	}
	resCh := make(chan runRes, 1)

	var (
		sessMu   sync.Mutex
		activeSS *ssh.Session
		aborted  bool
	)
	cancelCollect := func() (blockedInNewSession bool) {
		sessMu.Lock()
		aborted = true
		ss := activeSS
		sessMu.Unlock()
		if ss != nil {
			_ = ss.Close()
			return false
		}
		return true
	}

	go func() {
		defer releaseInFlight()

		sshSess, sessErr := client.NewSession()
		if sessErr != nil {
			resCh <- runRes{err: fmt.Errorf("monitor session: %w", sessErr)}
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

		stdoutPipe, pipeErr := sshSess.StdoutPipe()
		if pipeErr != nil {
			resCh <- runRes{err: pipeErr}
			return
		}
		if startErr := sshSess.Start(collectScript); startErr != nil {
			resCh <- runRes{err: startErr}
			return
		}
		raw, _ := io.ReadAll(io.LimitReader(stdoutPipe, 512*1024))
		waitErr := sshSess.Wait()
		if waitErr != nil && len(raw) == 0 {
			resCh <- runRes{err: waitErr}
			return
		}
		resCh <- runRes{out: string(raw)}
	}()

	timer := time.NewTimer(6 * time.Second)
	defer timer.Stop()

	var rawOut string
	select {
	case res := <-resCh:
		if res.err != nil {
			return model.ServerMetrics{}, res.err
		}
		rawOut = res.out
	case <-timer.C:
		if cancelCollect() {
			s.mu.Lock()
			if cur, exists := s.states[sessionID]; exists && cur.inFlight {
				cur.stalled = true
			}
			s.mu.Unlock()
			return model.ServerMetrics{}, fmt.Errorf("监控建立 SSH 通道超时（连接可能已僵死，建议重连）")
		}
		return model.ServerMetrics{}, fmt.Errorf("监控采集超时（可稍后重试）")
	}

	sections := parseSections(rawOut)
	now := time.Now()
	m := model.ServerMetrics{
		SessionID: sessionID,
		Hostname:  strings.TrimSpace(sections["HOST"]),
		OS:        strings.TrimSpace(sections["OS"]),
		Uptime:    formatUptime(strings.TrimSpace(sections["UPTIME"])),
		LoadAvg:   formatLoad(strings.TrimSpace(sections["LOAD"])),
		Disks:     []model.DiskMetric{},
		Processes: []model.ProcessMetric{},
		Timestamp: now.Unix(),
	}

	s.mu.Lock()
	st, ok = s.states[sessionID]
	if !ok {
		st = &sessionState{}
		s.states[sessionID] = st
	}

	// CPU delta calculation (guarded against counter rollback / underflow)
	if curCPU := parseCPU(sections["CPU"]); curCPU != nil {
		if st.prevCPU != nil && curCPU.total > st.prevCPU.total {
			totalDelta := float64(curCPU.total - st.prevCPU.total)
			var idleDelta float64
			if curCPU.idle >= st.prevCPU.idle {
				idleDelta = float64(curCPU.idle - st.prevCPU.idle)
			}
			m.CPUPercent = clampPct((1.0 - idleDelta/totalDelta) * 100)
		}
		st.prevCPU = curCPU
	}

	// Memory
	m.MemTotal, m.MemUsed, m.MemPercent = parseMem(sections["MEM"])

	// Network delta calculation
	if rx, tx, hasNet := parseNet(sections["NET"]); hasNet {
		if st.prevNet != nil {
			dt := now.Sub(st.prevNet.ts).Seconds()
			if dt > 0.2 {
				if rx >= st.prevNet.rx {
					m.NetRxSpeed = float64(rx-st.prevNet.rx) / dt
				}
				if tx >= st.prevNet.tx {
					m.NetTxSpeed = float64(tx-st.prevNet.tx) / dt
				}
			}
		}
		st.prevNet = &netSample{rx: rx, tx: tx, ts: now}
	}

	// Disks
	m.Disks, m.DiskTotal, m.DiskUsed, m.DiskPercent = parseDisks(sections["DISK"])

	// Processes
	m.Processes = parseProcs(sections["PROC"])

	cp := m
	st.latest = &cp
	s.mu.Unlock()

	return m, nil
}

func parseSections(out string) map[string]string {
	res := make(map[string]string)
	var curKey string
	var buf strings.Builder
	for _, line := range strings.Split(out, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "===") && strings.HasSuffix(trimmed, "===") && len(trimmed) > 6 {
			if curKey != "" {
				res[curKey] = buf.String()
			}
			curKey = strings.Trim(trimmed, "=")
			buf.Reset()
			continue
		}
		if curKey != "" {
			buf.WriteString(line)
			buf.WriteByte('\n')
		}
	}
	if curKey != "" {
		res[curKey] = buf.String()
	}
	return res
}

func parseCPU(sec string) *cpuSample {
	fields := strings.Fields(sec)
	if len(fields) < 5 || fields[0] != "cpu" {
		return nil
	}
	var vals []uint64
	for _, f := range fields[1:] {
		v, err := strconv.ParseUint(f, 10, 64)
		if err != nil {
			continue
		}
		vals = append(vals, v)
	}
	if len(vals) < 4 {
		return nil
	}
	// Linux /proc/stat columns 9-10 (guest, guest_nice) are already accounted for in user/nice.
	if len(vals) > 8 {
		vals = vals[:8]
	}
	var total uint64
	for _, v := range vals {
		total += v
	}
	idle := vals[3]
	if len(vals) > 4 {
		idle += vals[4] // iowait
	}
	return &cpuSample{idle: idle, total: total}
}

func parseMem(sec string) (total, used uint64, pct float64) {
	kv := make(map[string]uint64)
	for _, line := range strings.Split(sec, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		key := strings.TrimSuffix(fields[0], ":")
		v, err := strconv.ParseUint(fields[1], 10, 64)
		if err == nil {
			kv[key] = v * 1024 // kB to bytes
		}
	}
	total = kv["MemTotal"]
	if total == 0 {
		return 0, 0, 0
	}
	avail, ok := kv["MemAvailable"]
	if !ok {
		avail = kv["MemFree"] + kv["Buffers"] + kv["Cached"]
	}
	if total > avail {
		used = total - avail
	}
	pct = clampPct(float64(used) * 100 / float64(total))
	return
}

func parseNet(sec string) (rx, tx uint64, ok bool) {
	for _, line := range strings.Split(sec, "\n") {
		colon := strings.IndexByte(line, ':')
		if colon < 0 {
			continue
		}
		iface := strings.TrimSpace(line[:colon])
		if iface == "lo" || iface == "" ||
			strings.HasPrefix(iface, "veth") ||
			strings.HasPrefix(iface, "docker") ||
			strings.HasPrefix(iface, "br-") ||
			strings.HasPrefix(iface, "virbr") {
			continue
		}
		fields := strings.Fields(line[colon+1:])
		if len(fields) < 9 {
			continue
		}
		r, err1 := strconv.ParseUint(fields[0], 10, 64)
		t, err2 := strconv.ParseUint(fields[8], 10, 64)
		if err1 == nil && err2 == nil {
			rx += r
			tx += t
			ok = true
		}
	}
	return
}

func parseDisks(sec string) ([]model.DiskMetric, uint64, uint64, float64) {
	disks := []model.DiskMetric{}
	seenMount := map[string]bool{}
	var rootTotal, rootUsed uint64
	var rootPct float64

	for _, line := range strings.Split(sec, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 6 {
			continue
		}
		fs := fields[0]
		mount := fields[5]
		if !strings.HasPrefix(fs, "/dev/") && mount != "/" {
			continue
		}
		if seenMount[mount] {
			continue
		}
		seenMount[mount] = true

		tot, err1 := strconv.ParseUint(fields[1], 10, 64)
		used, err2 := strconv.ParseUint(fields[2], 10, 64)
		if err1 != nil || err2 != nil || tot == 0 {
			continue
		}
		pct := clampPct(float64(used) * 100 / float64(tot))
		disks = append(disks, model.DiskMetric{
			Mount:   mount,
			Total:   tot,
			Used:    used,
			Percent: pct,
		})
		if mount == "/" || rootTotal == 0 {
			rootTotal = tot
			rootUsed = used
			rootPct = pct
		}
	}
	return disks, rootTotal, rootUsed, rootPct
}

func parseProcs(sec string) []model.ProcessMetric {
	procs := []model.ProcessMetric{}
	for _, line := range strings.Split(sec, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		cpuVal, _ := strconv.ParseFloat(fields[2], 64)
		memVal, _ := strconv.ParseFloat(fields[3], 64)
		procs = append(procs, model.ProcessMetric{
			PID:     fields[0],
			Command: fields[1],
			CPU:     cpuVal,
			Mem:     memVal,
		})
	}
	return procs
}

func formatUptime(sec string) string {
	fields := strings.Fields(sec)
	if len(fields) == 0 {
		return "-"
	}
	secs, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return "-"
	}
	totalMin := int(secs / 60)
	days := totalMin / (60 * 24)
	hours := (totalMin % (60 * 24)) / 60
	mins := totalMin % 60
	if days > 0 {
		return fmt.Sprintf("%d天 %d时", days, hours)
	}
	if hours > 0 {
		return fmt.Sprintf("%d时 %d分", hours, mins)
	}
	return fmt.Sprintf("%d分", mins)
}

func formatLoad(sec string) string {
	fields := strings.Fields(sec)
	if len(fields) < 3 {
		return "-"
	}
	return fmt.Sprintf("%s / %s / %s", fields[0], fields[1], fields[2])
}

func clampPct(v float64) float64 {
	if math.IsNaN(v) || v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return math.Round(v*10) / 10
}
