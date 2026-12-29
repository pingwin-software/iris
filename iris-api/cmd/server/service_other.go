//go:build !windows

package main

import "context"

// runAsService reports false: only Windows has a service control manager that
// starts the binary itself.
func runAsService(func(context.Context) error) (bool, error) {
	return false, nil
}
