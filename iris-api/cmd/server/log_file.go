package main

import (
	"log"
	"os"
	"runtime/debug"
	"sync"

	"github.com/go-chi/chi/v5/middleware"
)

// maxLogFileBytes is the size at which a log file is moved to "<name>.1",
// replacing the previous one, so the log never outgrows about twice this.
const maxLogFileBytes = 10 << 20

// logFile is an append-only file writer that rotates itself by size. A Windows
// service has no stdout and no container runtime collecting it.
type logFile struct {
	mu       sync.Mutex
	path     string
	maxBytes int64
	file     *os.File
	size     int64
}

func openLogFile(path string, maxBytes int64) (*logFile, error) {
	l := &logFile{path: path, maxBytes: maxBytes}
	if err := l.open(); err != nil {
		return nil, err
	}
	return l, nil
}

func (l *logFile) open() error {
	file, err := os.OpenFile(l.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		return err
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return err
	}
	l.file, l.size = file, info.Size()
	return nil
}

func (l *logFile) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file == nil {
		if err := l.open(); err != nil {
			return 0, err
		}
	}
	if l.size > 0 && l.size+int64(len(p)) > l.maxBytes {
		// Windows cannot rename an open file, so close it first. A failed
		// rename only means the current file keeps growing.
		_ = l.file.Close()
		l.file = nil
		_ = os.Rename(l.path, l.path+".1")
		if err := l.open(); err != nil {
			return 0, err
		}
	}
	n, err := l.file.Write(p)
	l.size += int64(n)
	return n, err
}

// useLogFile sends the process log and chi's request log to path, and Go crash
// traces to "<path>.crash" (a separate file: the runtime keeps it open, which
// would block rotation on Windows).
func useLogFile(path string) error {
	file, err := openLogFile(path, maxLogFileBytes)
	if err != nil {
		return err
	}
	log.SetOutput(file)
	middleware.DefaultLogger = middleware.RequestLogger(&middleware.DefaultLogFormatter{
		Logger:  log.Default(),
		NoColor: true,
	})
	crash, err := os.OpenFile(path+".crash", os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		return err
	}
	defer crash.Close() // SetCrashOutput keeps its own duplicate.
	return debug.SetCrashOutput(crash, debug.CrashOptions{})
}
