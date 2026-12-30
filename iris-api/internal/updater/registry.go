package updater

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"time"
)

const (
	versionLabel   = "org.opencontainers.image.version"
	manifestAccept = "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, " +
		"application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json"
)

// Registry reads public image metadata (GHCR), without credentials.
type Registry struct {
	BaseURL string   // https://ghcr.io
	Images  []string // pingwin-software/iris-backend, ...
	Client  *http.Client
}

// Stable returns the version the ":stable" tag of every image points to. The
// images are tagged one after another, so until they agree there is no offer.
func (r Registry) Stable(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	version := ""
	for _, image := range r.Images {
		found, err := r.taggedVersion(ctx, image, "stable")
		if err != nil {
			return "", fmt.Errorf("%s:stable: %w", image, err)
		}
		if !ValidVersion(found) {
			return "", fmt.Errorf("%s:stable carries no version (%q)", image, found)
		}
		if version != "" && version != found {
			return "", fmt.Errorf("stable images disagree: %s and %s", version, found)
		}
		version = found
	}
	return version, nil
}

type manifest struct {
	Config struct {
		Digest string `json:"digest"`
	} `json:"config"`
	Manifests []struct {
		Digest   string `json:"digest"`
		Platform struct {
			OS           string `json:"os"`
			Architecture string `json:"architecture"`
		} `json:"platform"`
	} `json:"manifests"`
}

func (r Registry) taggedVersion(ctx context.Context, image, tag string) (string, error) {
	var auth struct {
		Token string `json:"token"`
	}
	if err := r.get(ctx, "/token?scope="+url.QueryEscape("repository:"+image+":pull"), "", &auth); err != nil {
		return "", err
	}
	var top manifest
	if err := r.get(ctx, "/v2/"+image+"/manifests/"+tag, auth.Token, &top); err != nil {
		return "", err
	}
	if top.Config.Digest == "" {
		digest := ""
		for _, entry := range top.Manifests {
			if entry.Platform.OS == "linux" && entry.Platform.Architecture == runtime.GOARCH {
				digest = entry.Digest
			}
		}
		if digest == "" {
			return "", fmt.Errorf("no image for linux/%s", runtime.GOARCH)
		}
		if err := r.get(ctx, "/v2/"+image+"/manifests/"+digest, auth.Token, &top); err != nil {
			return "", err
		}
	}
	var config struct {
		Config struct {
			Labels map[string]string `json:"Labels"`
		} `json:"config"`
	}
	if err := r.get(ctx, "/v2/"+image+"/blobs/"+top.Config.Digest, auth.Token, &config); err != nil {
		return "", err
	}
	return config.Config.Labels[versionLabel], nil
}

func (r Registry) get(ctx context.Context, path, token string, target any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(r.BaseURL, "/")+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", manifestAccept)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := r.Client
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("registry answered %s", res.Status)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(target)
}
