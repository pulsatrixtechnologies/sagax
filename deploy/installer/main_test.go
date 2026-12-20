package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func write(t *testing.T, path, data string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestOffline(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "bundle.tgz")
	state := filepath.Join(root, "pending")
	pin := fmt.Sprintf("%x", sha256.Sum256([]byte("valid")))
	archive := filepath.Join(state, "verified.tgz")
	receipt := filepath.Join(state, "ready")
	write(t, source, "modified")
	if err := prepare(source, state, pin, nil); !errors.Is(err, errIntegrity) {
		t.Fatalf("tampered: %v", err)
	}
	for _, path := range []string{archive, receipt} {
		if _, err := os.Lstat(path); !os.IsNotExist(err) {
			t.Fatal("published invalid input")
		}
	}
	t.Log("modified package refused before handoff")
	write(t, source, "valid")
	interrupted := errors.New("interrupted")
	if err := prepare(source, state, pin, func() error { return interrupted }); !errors.Is(err, interrupted) {
		t.Fatal(err)
	}
	before, err := os.Stat(archive)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(receipt); !os.IsNotExist(err) {
		t.Fatal("early receipt")
	}
	t.Log("interrupted after verified copy")
	if err := os.Remove(source); err != nil {
		t.Fatal(err)
	}
	for _, step := range []string{"resume without source", "repeat"} {
		if err := prepare(source, state, pin, nil); err != nil {
			t.Fatal(err)
		}
		after, err := os.Stat(archive)
		if err != nil || !os.SameFile(before, after) {
			t.Fatal("copy replaced")
		}
		data, err := os.ReadFile(receipt)
		if err != nil || string(data) != pin+"\n" {
			t.Fatal("bad handoff")
		}
		t.Log(step, "ok")
	}
	write(t, archive, "changed")
	if err := prepare(source, state, pin, nil); !errors.Is(err, errIntegrity) {
		t.Fatal("trusted stale receipt")
	}
	t.Log("changed checkpoint rejected")
}

func TestPreserve(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "bundle.tgz")
	write(t, source, "valid")
	pin := fmt.Sprintf("%x", sha256.Sum256([]byte("valid")))
	if prepare(source, root, "", nil) == nil {
		t.Fatal("missing pin accepted")
	}
	archive := filepath.Join(root, "verified.tgz")
	write(t, archive, "existing")
	if prepare(source, root, pin, nil) == nil {
		t.Fatal("conflict accepted")
	}
	if data, err := os.ReadFile(archive); err != nil || string(data) != "existing" {
		t.Fatal("existing file lost")
	}
}
