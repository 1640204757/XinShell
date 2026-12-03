package store

import (
	"os"
	"path/filepath"
	"testing"

	"XinShell/internal/model"
)

func TestStoreHostSecretsAndKnownHosts(t *testing.T) {
	tmp := t.TempDir()
	s := &Store{
		baseDir:  tmp,
		bgDir:    filepath.Join(tmp, "backgrounds"),
		filePath: filepath.Join(tmp, "config.json"),
	}
	if err := os.MkdirAll(s.bgDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := s.load(); err != nil {
		t.Fatalf("load failed: %v", err)
	}

	// 1. Save host with remembered password
	saved, err := s.SaveHost(model.HostConfig{
		Name:             "Web01",
		Host:             "10.0.0.1",
		Username:         "root",
		RememberPassword: true,
		Password:         "top-secret",
	})
	if err != nil {
		t.Fatalf("SaveHost failed: %v", err)
	}
	if saved.Password != "" {
		t.Fatalf("public host must not expose plaintext password")
	}
	if !saved.HasSavedPassword {
		t.Fatalf("expected HasSavedPassword=true")
	}

	// 2. Edit host name without re-entering password -> keeps encrypted password
	saved.Name = "Web01-Prod"
	saved.Password = ""
	updated, err := s.SaveHost(saved)
	if err != nil {
		t.Fatalf("SaveHost update failed: %v", err)
	}
	if !updated.HasSavedPassword {
		t.Fatalf("expected HasSavedPassword to be preserved on metadata edit")
	}
	sec, err := s.GetHostSecrets(updated.ID)
	if err != nil || sec.Password != "top-secret" {
		t.Fatalf("expected preserved decrypted password, got %q err=%v", sec.Password, err)
	}

	// 3. Uncheck RememberPassword -> wipes stored password
	updated.RememberPassword = false
	cleared, err := s.SaveHost(updated)
	if err != nil {
		t.Fatalf("SaveHost clear failed: %v", err)
	}
	if cleared.HasSavedPassword {
		t.Fatalf("expected HasSavedPassword=false after unchecking remember")
	}

	// 4. KnownHost trust & lookup
	if err := s.TrustKnownHost("10.0.0.1:22", "ssh-ed25519", "SHA256:abc"); err != nil {
		t.Fatalf("TrustKnownHost failed: %v", err)
	}
	kh, ok := s.GetKnownHost("10.0.0.1:22")
	if !ok || kh.Fingerprint != "SHA256:abc" {
		t.Fatalf("unexpected known host: %+v ok=%v", kh, ok)
	}
}

func TestHostIdentityChangedAndOSHintIsolation(t *testing.T) {
	base := model.HostConfig{
		Name:     "App",
		Protocol: model.ProtocolSSH,
		Host:     "10.0.0.5",
		Port:     22,
		Username: "root",
		Notes:    "old",
	}
	sameNotes := base
	sameNotes.Notes = "new"
	sameNotes.Name = "App2"
	if HostIdentityChanged(base, sameNotes) {
		t.Fatalf("notes/name edit must not trigger identity change")
	}

	for name, mut := range map[string]func(*model.HostConfig){
		"host":     func(h *model.HostConfig) { h.Host = "10.0.0.6" },
		"port":     func(h *model.HostConfig) { h.Port = 2222 },
		"username": func(h *model.HostConfig) { h.Username = "ubuntu" },
		"protocol": func(h *model.HostConfig) { h.Protocol = model.ProtocolRDP },
	} {
		cand := base
		mut(&cand)
		if !HostIdentityChanged(base, cand) {
			t.Fatalf("expected identity change when modifying %s", name)
		}
	}

	tmp := t.TempDir()
	s := &Store{
		baseDir:  tmp,
		bgDir:    filepath.Join(tmp, "backgrounds"),
		filePath: filepath.Join(tmp, "config.json"),
	}
	_ = os.MkdirAll(s.bgDir, 0o700)
	if err := s.load(); err != nil {
		t.Fatal(err)
	}
	h, err := s.SaveHost(base)
	if err != nil {
		t.Fatal(err)
	}
	s.TouchHostConnected(h.ID, "")
	afterTouch := s.ListHosts()[0]
	if afterTouch.LastConnectedAt == 0 {
		t.Fatalf("expected LastConnectedAt > 0")
	}

	// UpdateHostOSHint updates OSHint once without altering LastConnectedAt
	s.UpdateHostOSHint(h.ID, "debian")
	afterHint := s.ListHosts()[0]
	if afterHint.OSHint != "debian" {
		t.Fatalf("expected OSHint=debian, got %q", afterHint.OSHint)
	}
	if afterHint.LastConnectedAt != afterTouch.LastConnectedAt {
		t.Fatalf("UpdateHostOSHint must not alter LastConnectedAt")
	}
}

func TestImportHostsJumpRemapAndAtomicValidation(t *testing.T) {
	newStore := func() *Store {
		tmp := t.TempDir()
		s := &Store{
			baseDir:  tmp,
			bgDir:    filepath.Join(tmp, "backgrounds"),
			filePath: filepath.Join(tmp, "config.json"),
		}
		_ = os.MkdirAll(s.bgDir, 0o700)
		if err := s.load(); err != nil {
			t.Fatal(err)
		}
		return s
	}

	src := newStore()
	bastion, err := src.SaveHost(model.HostConfig{
		Name: "Bastion", Protocol: model.ProtocolSSH, Host: "1.2.3.4", Port: 22, Username: "ops",
	})
	if err != nil {
		t.Fatal(err)
	}
	target, err := src.SaveHost(model.HostConfig{
		Name: "InternalDB", Protocol: model.ProtocolSSH, Host: "10.0.0.9", Port: 22, Username: "root", JumpHostID: bastion.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	exported, err := src.ExportHostsJSON()
	if err != nil {
		t.Fatal(err)
	}

	// Import into a clean store: both must be imported and JumpHostID must remap to the NEW bastion ID
	dst := newStore()
	count, err := dst.ImportHostsJSON(exported)
	if err != nil || count != 2 {
		t.Fatalf("expected 2 imported hosts, got count=%d err=%v", count, err)
	}
	list := dst.ListHosts()
	var importedBastion, importedTarget model.HostConfig
	for _, h := range list {
		if h.Name == "Bastion" {
			importedBastion = h
		} else if h.Name == "InternalDB" {
			importedTarget = h
		}
	}
	if importedBastion.ID == "" || importedBastion.ID == bastion.ID {
		t.Fatalf("expected fresh ID for imported bastion, got %q (orig %q)", importedBastion.ID, bastion.ID)
	}
	if importedTarget.ID == "" || importedTarget.ID == target.ID {
		t.Fatalf("expected fresh ID for imported target")
	}
	if importedTarget.JumpHostID != importedBastion.ID {
		t.Fatalf("expected JumpHostID remapped to %q, got %q", importedBastion.ID, importedTarget.JumpHostID)
	}

	// Batch with 1 valid + 1 invalid record must fail atomically with 0 records inserted
	badStore := newStore()
	badPayload := `[{"id":"a","name":"Good","protocol":"ssh","host":"10.0.0.1","port":22},{"id":"b","name":"Bad","protocol":"ssh","host":"","port":22}]`
	if n, err := badStore.ImportHostsJSON(badPayload); err == nil || n != 0 {
		t.Fatalf("expected atomic validation failure, got n=%d err=%v", n, err)
	}
	if len(badStore.ListHosts()) != 0 {
		t.Fatalf("expected 0 hosts after failed import, got %d", len(badStore.ListHosts()))
	}

	// Dangling JumpHostID must fail cleanly
	danglingPayload := `[{"id":"t1","name":"Orphan","protocol":"ssh","host":"10.0.0.2","port":22,"jumpHostId":"missing-jump"}]`
	if n, err := badStore.ImportHostsJSON(danglingPayload); err == nil || n != 0 {
		t.Fatalf("expected dangling JumpHostID error, got n=%d err=%v", n, err)
	}

	// Deleting a jump host still referenced by InternalDB must be refused so exported backups remain restorable
	if err := src.DeleteHost(bastion.ID); err == nil {
		t.Fatalf("expected DeleteHost to reject deleting referenced jump host")
	}

	// Changing a referenced jump host's protocol away from SSH (e.g. to RDP) must ALSO be refused
	rdpBastion := bastion
	rdpBastion.Protocol = model.ProtocolRDP
	rdpBastion.Port = 3389
	if _, err := src.SaveHost(rdpBastion); err == nil {
		t.Fatalf("expected SaveHost to reject changing referenced jump host protocol to RDP")
	}
	// Verify full export is still cleanly restorable after the rejected delete & protocol change
	stillValidExport, err := src.ExportHostsJSON()
	if err != nil {
		t.Fatal(err)
	}
	restoreCheck := newStore()
	if n, err := restoreCheck.ImportHostsJSON(stillValidExport); err != nil || n != 2 {
		t.Fatalf("export after rejected jump-host mutations must restore all 2 hosts, got n=%d err=%v", n, err)
	}

	// Saving a cyclic or non-existent jump host must be rejected
	bastion.JumpHostID = target.ID
	if _, err := src.SaveHost(bastion); err == nil {
		t.Fatalf("expected SaveHost to reject cyclic jump host chain")
	}
	bastion.JumpHostID = ""

	// Unbinding InternalDB allows deleting Bastion cleanly, and full export remains restorable
	target.JumpHostID = ""
	if _, err := src.SaveHost(target); err != nil {
		t.Fatalf("unbinding jump host failed: %v", err)
	}
	if err := src.DeleteHost(bastion.ID); err != nil {
		t.Fatalf("deleting unbound bastion failed: %v", err)
	}
	postDeleteExport, err := src.ExportHostsJSON()
	if err != nil {
		t.Fatal(err)
	}
	verifyStore := newStore()
	if n, err := verifyStore.ImportHostsJSON(postDeleteExport); err != nil || n != 1 {
		t.Fatalf("exported backup after unbind+delete must restore cleanly, got n=%d err=%v", n, err)
	}
}

func TestClearingAllQuickCommandsPersistsAcrossReload(t *testing.T) {
	tmp := t.TempDir()
	openStore := func() *Store {
		s := &Store{
			baseDir:  tmp,
			bgDir:    filepath.Join(tmp, "backgrounds"),
			filePath: filepath.Join(tmp, "config.json"),
		}
		_ = os.MkdirAll(s.bgDir, 0o700)
		if err := s.load(); err != nil {
			t.Fatal(err)
		}
		return s
	}

	s := openStore()
	initial := s.ListQuickCommands()
	if len(initial) == 0 {
		t.Fatalf("expected default quick commands on fresh store")
	}
	for _, qc := range initial {
		if err := s.DeleteQuickCommand(qc.ID); err != nil {
			t.Fatalf("DeleteQuickCommand(%s) failed: %v", qc.ID, err)
		}
	}
	if got := s.ListQuickCommands(); len(got) != 0 {
		t.Fatalf("expected 0 quick commands after deleting all, got %d", len(got))
	}

	// Saving another setting (e.g. appearance) must keep QuickCommands as [] rather than nil
	curApp := s.GetSettings().Appearance
	curApp.Theme = "dark"
	if _, err := s.SaveAppearance(curApp); err != nil {
		t.Fatalf("SaveAppearance failed: %v", err)
	}

	// Reload from disk: explicitly emptied list must remain empty (NOT resurrect defaults)
	reloaded := openStore()
	if got := reloaded.ListQuickCommands(); len(got) != 0 {
		t.Fatalf("expected 0 quick commands after reload, got %d", len(got))
	}
}
