package updater

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	versionKey      = "IRIS_VERSION"
	keepUpdateDumps = 5
)

// Compose drives the install in Home with `docker compose`. Home must be the
// same path inside this container as on the host: the bind mounts in the
// compose files are relative to it.
type Compose struct {
	Home string
	// WebURL is the web app as seen from the compose network.
	WebURL string
	Images []string // full names without a tag, for the clean-up
	// StartTimeout covers database migrations as well.
	StartTimeout time.Duration
}

func (c Compose) envPath() string { return filepath.Join(c.Home, ".env") }

var versionLine = regexp.MustCompile(`(?m)^` + versionKey + `=(.*)$`)

func (c Compose) CurrentVersion() (string, error) {
	data, err := os.ReadFile(c.envPath())
	if err != nil {
		return "", err
	}
	found := versionLine.FindSubmatch(data)
	if found == nil || !ValidVersion(strings.TrimSpace(string(found[1]))) {
		return "", fmt.Errorf("%s has no valid %s", c.envPath(), versionKey)
	}
	return strings.TrimSpace(string(found[1])), nil
}

func (c Compose) pin(version string) error {
	if !ValidVersion(version) {
		return fmt.Errorf("invalid version %q", version)
	}
	data, err := os.ReadFile(c.envPath())
	if err != nil {
		return err
	}
	if !versionLine.Match(data) {
		return fmt.Errorf("%s has no %s", c.envPath(), versionKey)
	}
	return writeFileAtomic(c.envPath(), versionLine.ReplaceAll(data, []byte(versionKey+"="+version)), 0o600)
}

// docker runs one command. Its environment is built from scratch, because
// compose prefers the environment over .env.
func (c Compose) docker(ctx context.Context, stdin io.Reader, stdout io.Writer, env []string, args ...string) error {
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Dir = c.Home
	cmd.Env = append([]string{"PATH=" + os.Getenv("PATH"), "HOME=/root"}, env...)
	cmd.Stdin = stdin
	cmd.Stdout = stdout
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		text := strings.TrimSpace(stderr.String())
		if len(text) > 2000 {
			text = text[len(text)-2000:]
		}
		return fmt.Errorf("docker %s: %w: %s", strings.Join(args, " "), err, text)
	}
	return nil
}

func (c Compose) compose(ctx context.Context, args ...string) error {
	return c.docker(ctx, nil, io.Discard, nil, append([]string{"compose"}, args...)...)
}

func (c Compose) Pull(ctx context.Context, version string) error {
	if !ValidVersion(version) {
		return fmt.Errorf("invalid version %q", version)
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	return c.docker(ctx, nil, io.Discard, []string{versionKey + "=" + version},
		"compose", "pull", "--quiet", "backend", "frontend")
}

func (c Compose) StopApp(ctx context.Context) error {
	return c.compose(ctx, "stop", "frontend", "backend")
}

func (c Compose) StartApp(ctx context.Context, version string) error {
	if err := c.pin(version); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, c.StartTimeout+2*time.Minute)
	defer cancel()
	if err := c.compose(ctx, "up", "-d", "--no-deps", "--wait",
		"--wait-timeout", fmt.Sprint(int(c.StartTimeout.Seconds())), "backend"); err != nil {
		return err
	}
	if err := c.compose(ctx, "up", "-d", "--no-deps", "frontend"); err != nil {
		return err
	}
	var err error
	for i := 0; i < 30; i++ {
		if err = c.answers(ctx, version); err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
	return err
}

// answers checks what a browser would see: the right web app, with the API
// behind it.
func (c Compose) answers(ctx context.Context, version string) error {
	if _, err := httpGet(ctx, c.WebURL+"/api/healthz"); err != nil {
		return err
	}
	body, err := httpGet(ctx, c.WebURL+"/version.json")
	if err != nil {
		return err
	}
	if !strings.Contains(body, `"`+version+`"`) {
		return fmt.Errorf("the web app reports %s, not %s", strings.TrimSpace(body), version)
	}
	return nil
}

func httpGet(ctx context.Context, url string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 4096))
	if err == nil && res.StatusCode != http.StatusOK {
		err = fmt.Errorf("%s answered %s", url, res.Status)
	}
	return string(body), err
}

func (c Compose) Dump(ctx context.Context, from, to string) (string, error) {
	dir := filepath.Join(c.Home, "backups")
	path := filepath.Join(dir, fmt.Sprintf("pre-update-%s-to-%s-%s.dump", from, to, time.Now().Format("20060102-150405")))
	file, err := os.OpenFile(path+".partial", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	defer os.Remove(file.Name())
	err = c.docker(ctx, nil, file, nil, "compose", "exec", "-T", "db", "pg_dump", "-U", "iris", "-d", "iris", "--format=custom")
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return "", err
	}
	// Reading the table of contents back proves the copy is a whole archive.
	if err := c.withFile(ctx, file.Name(), "compose", "exec", "-T", "db", "pg_restore", "--list"); err != nil {
		return "", err
	}
	return path, os.Rename(file.Name(), path)
}

func (c Compose) withFile(ctx context.Context, path string, args ...string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	return c.docker(ctx, file, io.Discard, nil, args...)
}

func (c Compose) sql(ctx context.Context, statement string) error {
	return c.compose(ctx, "exec", "-T", "db", "psql", "-v", "ON_ERROR_STOP=1", "-U", "iris", "-d", "postgres", "-qc", statement)
}

// Restore loads the dump beside the live database and swaps them only once it
// is complete.
func (c Compose) Restore(ctx context.Context, dump string) error {
	if dump == "" {
		return errors.New("no dump to restore")
	}
	for _, statement := range []string{"drop database if exists iris_restore with (force)", "create database iris_restore"} {
		if err := c.sql(ctx, statement); err != nil {
			return err
		}
	}
	if err := c.withFile(ctx, dump, "compose", "exec", "-T", "db",
		"pg_restore", "-U", "iris", "-d", "iris_restore", "--no-owner", "--exit-on-error"); err != nil {
		return err
	}
	for _, statement := range []string{
		"drop database if exists iris_failed with (force)",
		"select pg_terminate_backend(pid) from pg_stat_activity where datname in ('iris', 'iris_restore') and pid <> pg_backend_pid()",
		"begin; alter database iris rename to iris_failed; alter database iris_restore rename to iris; commit",
		"drop database if exists iris_failed with (force)",
	} {
		if err := c.sql(ctx, statement); err != nil {
			return err
		}
	}
	return nil
}

// Cleanup is best effort. Images still used by a container are kept by Docker.
func (c Compose) Cleanup(ctx context.Context) {
	for _, image := range c.Images {
		var out bytes.Buffer
		if err := c.docker(ctx, nil, &out, nil, "image", "ls", "--format", "{{.Repository}}:{{.Tag}}", image); err != nil {
			log.Printf("clean up: %v", err)
			continue
		}
		for _, name := range strings.Fields(out.String()) {
			_ = c.docker(ctx, nil, io.Discard, nil, "image", "rm", name)
		}
	}
	dumps, _ := filepath.Glob(filepath.Join(c.Home, "backups", "pre-update-*.dump"))
	sort.Slice(dumps, func(i, j int) bool { return modified(dumps[i]).After(modified(dumps[j])) })
	for i, path := range dumps {
		if i >= keepUpdateDumps {
			_ = os.Remove(path)
		}
	}
}

func modified(path string) time.Time {
	info, err := os.Stat(path)
	if err != nil {
		return time.Time{}
	}
	return info.ModTime()
}
