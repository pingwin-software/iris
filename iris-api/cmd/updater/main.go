// The updater installs approved Iris versions on an on-premises server when an
// administrator asks for it in Settings. See internal/updater and
// deploy/nas/README.md.
package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/LosBobes/iris/iris-api/internal/buildinfo"
	"github.com/LosBobes/iris/iris-api/internal/updater"
)

func main() {
	home := os.Getenv("IRIS_HOME")
	if home == "" {
		log.Fatal("IRIS_HOME is required")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	images := []string{"pingwin-software/iris-backend", "pingwin-software/iris-frontend"}
	registry := updater.Registry{BaseURL: "https://ghcr.io", Images: images}
	offered := registry.Stable
	// Rehearsals run without the public registry (deploy/nas/test-update.sh).
	if version := os.Getenv("IRIS_UPDATER_TEST_OFFER"); version != "" {
		offered = func(context.Context) (string, error) { return version, nil }
	}
	engine := &updater.Engine{
		Dir:  home + "/updates",
		Home: home,
		Host: updater.Compose{
			Home:         home,
			WebURL:       "http://frontend",
			Images:       []string{"ghcr.io/" + images[0], "ghcr.io/" + images[1]},
			StartTimeout: 5 * time.Minute,
		},
		Offered:       offered,
		CheckInterval: 6 * time.Hour,
		Poll:          2 * time.Second,
		Now:           time.Now,
	}
	log.Printf("iris-updater %s watching %s", buildinfo.Version, home)
	if err := engine.Run(ctx); err != nil {
		log.Fatal(err)
	}
}
