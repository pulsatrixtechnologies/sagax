// Standalone offline package staging. No archive code runs in this process.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Set only by the release builder before platform signing.
var packageSHA256 string
var errIntegrity = errors.New("package integrity failure")

func main() {
	exe, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	home, err := os.UserConfigDir()
	if err != nil {
		os.Exit(1)
	}
	source := filepath.Join(filepath.Dir(exe), "bundle.tgz")
	state := filepath.Join(home, "SagaxServer", "installer", "pending")
	if err := prepare(source, state, packageSHA256, nil); err != nil {
		fmt.Fprintln(os.Stderr, "Package preparation failed")
		os.Exit(1)
	}
}

func regular(path string) (*os.File, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errIntegrity
	}
	return os.Open(path)
}

type openInput func() (io.ReadCloser, error)

func stage(path, digest string, input openInput) error {
	src, err := input()
	if err != nil {
		return err
	}
	defer src.Close()
	tmp, err := os.CreateTemp(filepath.Dir(path), ".stage-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(tmp, h), src)
	if err == nil && hex.EncodeToString(h.Sum(nil)) != digest {
		err = errIntegrity
	}
	if err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Link(tmp.Name(), path); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	return nil
}

// Publish only complete files. A competing run can win but never be overwritten.
// Always verify the winner, including when resuming an earlier run.
func publish(path, digest string, input openInput) error {
	f, err := regular(path)
	if errors.Is(err, os.ErrNotExist) {
		if err := stage(path, digest, input); err != nil {
			return err
		}
		f, err = regular(path)
		if err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return err
	}
	if hex.EncodeToString(h.Sum(nil)) != digest {
		return errIntegrity
	}
	return nil
}

func prepare(source, state, pin string, checkpoint func() error) error {
	if raw, err := hex.DecodeString(pin); err != nil || len(raw) != sha256.Size {
		return errIntegrity
	}
	if err := os.MkdirAll(state, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(state)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errIntegrity
	}
	if err := publish(filepath.Join(state, "verified.tgz"), pin, func() (io.ReadCloser, error) {
		return regular(source)
	}); err != nil {
		return err
	}
	if checkpoint != nil {
		if err := checkpoint(); err != nil {
			return err
		}
	}
	receipt := pin + "\n"
	return publish(filepath.Join(state, "ready"), fmt.Sprintf("%x", sha256.Sum256([]byte(receipt))), func() (io.ReadCloser, error) {
		return io.NopCloser(strings.NewReader(receipt)), nil
	})
}
