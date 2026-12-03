package monitor

import "testing"

func TestParsers(t *testing.T) {
	raw := `
===HOST===
prod-node-01
===OS===
Ubuntu 24.04.1 LTS
===UPTIME===
90061.22 180000.00
===LOAD===
0.42 0.38 0.31 1/240 12345
===CPU===
cpu  1000 50 500 8000 450 0 0 0 0 0
===MEM===
MemTotal:       16384000 kB
MemFree:         2000000 kB
MemAvailable:    8192000 kB
===NET===
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1000 10 0 0 0 0 0 0 1000 10 0 0 0 0 0 0
  eth0: 500000 100 0 0 0 0 0 0 250000 80 0 0 0 0 0 0
===DISK===
/dev/sda1 100000000000 40000000000 60000000000 40% /
tmpfs 1000000 100 999900 1% /run
===PROC===
101 nginx 12.5 1.4
202 postgres 8.2 4.1
`
	secs := parseSections(raw)
	if got := formatUptime(secs["UPTIME"]); got != "1天 1时" {
		t.Fatalf("unexpected uptime: %q", got)
	}
	if got := formatLoad(secs["LOAD"]); got != "0.42 / 0.38 / 0.31" {
		t.Fatalf("unexpected load: %q", got)
	}
	cpu := parseCPU(secs["CPU"])
	if cpu == nil || cpu.total != 10000 || cpu.idle != 8450 {
		t.Fatalf("unexpected cpu sample: %+v", cpu)
	}
	tot, used, pct := parseMem(secs["MEM"])
	if tot == 0 || used != tot/2 || pct != 50.0 {
		t.Fatalf("unexpected mem: tot=%d used=%d pct=%.1f", tot, used, pct)
	}
	rx, tx, ok := parseNet(secs["NET"])
	if !ok || rx != 500000 || tx != 250000 {
		t.Fatalf("unexpected net: rx=%d tx=%d ok=%v", rx, tx, ok)
	}
	disks, _, _, rootPct := parseDisks(secs["DISK"])
	if len(disks) != 1 || rootPct != 40.0 {
		t.Fatalf("unexpected disks: %+v rootPct=%.1f", disks, rootPct)
	}
	procs := parseProcs(secs["PROC"])
	if len(procs) != 2 || procs[0].Command != "nginx" {
		t.Fatalf("unexpected procs: %+v", procs)
	}
}
