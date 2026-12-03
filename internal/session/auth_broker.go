package session

import (
	"context"
	"errors"
	"sync"
	"time"

	"XinShell/internal/model"

	"github.com/google/uuid"
)

// Emitter abstracts pushing events to the frontend (Wails runtime.EventsEmit).
type Emitter func(event string, data ...interface{})

// AuthBroker coordinates interactive credential and host-key prompts between Go and the UI.
type AuthBroker struct {
	mu      sync.Mutex
	pending map[string]chan model.AuthChallengeResponse
	emit    Emitter
}

// NewAuthBroker creates a broker with the given frontend event emitter.
func NewAuthBroker(emit Emitter) *AuthBroker {
	return &AuthBroker{
		pending: make(map[string]chan model.AuthChallengeResponse),
		emit:    emit,
	}
}

// Request sends an AuthChallenge to the UI and waits for a one-shot response or timeout.
func (b *AuthBroker) Request(ctx context.Context, ch model.AuthChallenge) (model.AuthChallengeResponse, error) {
	if ch.ChallengeID == "" {
		ch.ChallengeID = uuid.NewString()
	}
	waitCh := make(chan model.AuthChallengeResponse, 1)

	b.mu.Lock()
	b.pending[ch.ChallengeID] = waitCh
	b.mu.Unlock()

	cleanup := func(notifyDismiss bool) {
		b.mu.Lock()
		delete(b.pending, ch.ChallengeID)
		b.mu.Unlock()
		if notifyDismiss && b.emit != nil {
			b.emit("auth:dismiss", ch.ChallengeID)
		}
	}

	if b.emit != nil {
		b.emit("auth:challenge", ch)
	}

	timer := time.NewTimer(3 * time.Minute)
	defer timer.Stop()

	select {
	case resp := <-waitCh:
		cleanup(false)
		return resp, nil
	case <-timer.C:
		cleanup(true)
		return model.AuthChallengeResponse{}, errors.New("验证超时，请重新连接")
	case <-ctx.Done():
		cleanup(true)
		return model.AuthChallengeResponse{}, ctx.Err()
	}
}

// Respond atomically claims and resolves a pending challenge from the UI (strictly once).
func (b *AuthBroker) Respond(resp model.AuthChallengeResponse) bool {
	b.mu.Lock()
	ch, ok := b.pending[resp.ChallengeID]
	if ok {
		delete(b.pending, resp.ChallengeID)
	}
	b.mu.Unlock()
	if !ok {
		return false
	}
	select {
	case ch <- resp:
		return true
	default:
		return false
	}
}
