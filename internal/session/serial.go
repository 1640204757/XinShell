package session

import (
	"encoding/base64"
	"errors"
	"fmt"
	"sync"
	"time"

	"XinShell/internal/model"

	"go.bug.st/serial"
	"golang.org/x/crypto/ssh"
)

// ListSerialPorts enumerates available local COM/serial ports.
func ListSerialPorts() ([]string, error) {
	ports, err := serial.GetPortsList()
	if err != nil {
		return nil, err
	}
	if ports == nil {
		return []string{}, nil
	}
	return ports, nil
}

// SerialSession implements TerminalSession over a local serial port, reusing xterm.js on the frontend.
type SerialSession struct {
	info      model.SessionInfo
	port      serial.Port
	emit      Emitter
	onClosed  func(id string)
	closeOnce sync.Once
	stopCh    chan struct{}
	writeMu   sync.Mutex

	attachMu sync.Mutex
	attached bool
	backlog  []byte
}

func openSerial(
	sessionID string,
	host model.HostConfig,
	emit Emitter,
	onClosed func(id string),
) (*SerialSession, error) {
	if host.SerialPort == "" {
		return nil, errors.New("请选择串口端口（例如 COM3）")
	}
	baud := host.BaudRate
	if baud <= 0 {
		baud = 115200
	}
	dataBits := host.DataBits
	if dataBits <= 0 {
		dataBits = 8
	}
	stopBits := serial.OneStopBit
	if host.StopBits == 2 {
		stopBits = serial.TwoStopBits
	}
	parity := serial.NoParity
	switch host.Parity {
	case "odd":
		parity = serial.OddParity
	case "even":
		parity = serial.EvenParity
	}

	mode := &serial.Mode{
		BaudRate: baud,
		DataBits: dataBits,
		Parity:   parity,
		StopBits: stopBits,
	}
	p, err := serial.Open(host.SerialPort, mode)
	if err != nil {
		return nil, fmt.Errorf("打开串口 %s 失败: %w", host.SerialPort, err)
	}

	s := &SerialSession{
		info: model.SessionInfo{
			SessionID:   sessionID,
			HostID:      host.ID,
			Title:       host.Name,
			HostLabel:   fmt.Sprintf("%s @ %d", host.SerialPort, baud),
			Protocol:    model.ProtocolSerial,
			Status:      "connected",
			ConnectedAt: time.Now().Unix(),
		},
		port:     p,
		emit:     emit,
		onClosed: onClosed,
		stopCh:   make(chan struct{}),
	}

	go s.readLoop()
	return s, nil
}

func (s *SerialSession) readLoop() {
	buf := make([]byte, 2048)
	for {
		n, err := s.port.Read(buf)
		if n > 0 {
			chunk := make([]byte, n)
			copy(chunk, buf[:n])
			s.attachMu.Lock()
			if !s.attached {
				s.backlog = append(s.backlog, chunk...)
				if len(s.backlog) > maxPreAttachBacklog {
					s.backlog = s.backlog[len(s.backlog)-maxPreAttachBacklog:]
				}
				s.attachMu.Unlock()
			} else {
				s.attachMu.Unlock()
				if s.emit != nil {
					s.emit("terminal:data", TerminalDataEvent{
						SessionID: s.info.SessionID,
						DataB64:   base64.StdEncoding.EncodeToString(chunk),
					})
				}
			}
		}
		if err != nil {
			_ = s.closeWithReason(fmt.Sprintf("串口断开: %v", err))
			return
		}
		select {
		case <-s.stopCh:
			return
		default:
		}
	}
}

func (s *SerialSession) Attach() string {
	s.attachMu.Lock()
	defer s.attachMu.Unlock()
	s.attached = true
	if len(s.backlog) == 0 {
		return ""
	}
	out := base64.StdEncoding.EncodeToString(s.backlog)
	s.backlog = nil
	return out
}

func (s *SerialSession) Info() model.SessionInfo { return s.info }

func (s *SerialSession) Write(data []byte) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := s.port.Write(data)
	return err
}

func (s *SerialSession) Resize(cols, rows int) error { return nil }

func (s *SerialSession) SSHClient() *ssh.Client { return nil }

func (s *SerialSession) Close() error { return s.closeWithReason("用户关闭串口") }

func (s *SerialSession) closeWithReason(reason string) error {
	s.closeOnce.Do(func() {
		close(s.stopCh)
		_ = s.port.Close()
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
