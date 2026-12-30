# syntax=docker/dockerfile:1
#
# The updater of on-premises installs (iris-api/cmd/updater, D-033). It drives
# `docker compose` through the host's Docker socket, so it runs only where
# deploy/nas starts it, never on the hosted system. Build context: repo root.
FROM golang:1.26-alpine AS build
WORKDIR /src
COPY iris-api/go.mod iris-api/go.sum ./
RUN go mod download
COPY iris-api/ ./
COPY VERSION /VERSION
RUN version="$(tr -d ' \r\n' < /VERSION)" \
    && CGO_ENABLED=0 go build -trimpath \
        -ldflags="-s -w -X github.com/LosBobes/iris/iris-api/internal/buildinfo.Version=${version:-dev}" \
        -o /out/iris-updater ./cmd/updater

# docker:cli brings the docker command with the compose plugin.
FROM docker:29-cli
COPY --from=build /out/iris-updater /usr/local/bin/iris-updater
ENTRYPOINT ["/usr/local/bin/iris-updater"]
