package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadEnvFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "iris.env")
	content := "\ufeff# comment\r\nIRIS_TEST_A=one\r\n\r\nIRIS_TEST_URL=postgres://u:p@h/db?sslmode=disable\r\n"
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("IRIS_TEST_A", "inherited")
	t.Setenv("IRIS_TEST_URL", "")
	if err := loadEnvFile(path); err != nil {
		t.Fatal(err)
	}
	if got := os.Getenv("IRIS_TEST_A"); got != "one" {
		t.Errorf("IRIS_TEST_A = %q, want the file to win", got)
	}
	if got := os.Getenv("IRIS_TEST_URL"); got != "postgres://u:p@h/db?sslmode=disable" {
		t.Errorf("IRIS_TEST_URL = %q", got)
	}
}

func TestLoadEnvFileRejectsMalformedLine(t *testing.T) {
	path := filepath.Join(t.TempDir(), "iris.env")
	if err := os.WriteFile(path, []byte("NOT A PAIR\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := loadEnvFile(path); err == nil || !strings.Contains(err.Error(), ":1:") {
		t.Fatalf("error = %v, want it to name line 1", err)
	}
}

func TestLogFileRotates(t *testing.T) {
	path := filepath.Join(t.TempDir(), "iris.log")
	file, err := openLogFile(path, 10)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = file.file.Close() }()
	for _, line := range []string{"first--\n", "second-\n", "third--\n"} {
		if _, err := file.Write([]byte(line)); err != nil {
			t.Fatal(err)
		}
	}
	for name, want := range map[string]string{path: "third--\n", path + ".1": "second-\n"} {
		if got, err := os.ReadFile(name); err != nil || string(got) != want {
			t.Errorf("%s = %q, %v; want %q", filepath.Base(name), got, err, want)
		}
	}
}
