package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

// loadEnvFile sets environment variables from a KEY=VALUE file. The Windows
// service has no compose file or shell to give it its configuration, so the
// installer writes one (deploy/windows) and passes it with -env.
//
// Blank lines and lines starting with # are skipped; the value is everything
// after the first "=", taken literally. The file wins over the inherited
// environment: a stray machine-wide DATABASE_URL must not redirect the install.
func loadEnvFile(path string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()

	scanner := bufio.NewScanner(file)
	for number := 1; scanner.Scan(); number++ {
		// Notepad and Windows PowerShell may save the file with a UTF-8 BOM.
		line := strings.TrimSpace(strings.TrimPrefix(scanner.Text(), "\ufeff"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		key = strings.TrimSpace(key)
		if !ok || key == "" {
			return fmt.Errorf("%s:%d: expected KEY=VALUE", path, number)
		}
		if err := os.Setenv(key, strings.TrimSpace(value)); err != nil {
			return fmt.Errorf("%s:%d: %w", path, number, err)
		}
	}
	return scanner.Err()
}
