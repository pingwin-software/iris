---
bump: patch
---
Deploys no longer cause a burst of 502 errors: the web server is drained before the API restarts, and the API health check no longer waits 5 seconds.
