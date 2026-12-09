# Single definition of the project's checks, used by contributors and CI.
.DEFAULT_GOAL := check
.PHONY: check check-go check-viewer check-editor check-bombadil test-ui test-bombadil generate fmt help

# Everything that needs no browsers.
check: check-go check-viewer check-editor check-bombadil

# Needs only Go. Stops at the first failing step.
check-go:
	@unformatted=$$(gofmt -l .) || { echo "gofmt failed"; exit 1; }; \
	if [ -n "$$unformatted" ]; then \
		echo "gofmt: these files need formatting (run make fmt):"; \
		echo "$$unformatted"; \
		exit 1; \
	fi
	go mod tidy -diff
	go vet ./...
	INFERGEN_CHECK=true go generate ./...
	go test -race ./...

# Needs Node and `npm ci`.
check-viewer:
	npm run check:viewer

# Needs Node and `npm ci`. Type-checks the editor page, verifies that the
# committed bundle is current (npm run build:editor rebuilds it), and runs its
# unit tests.
check-editor:
	npm run check:editor

# Needs Node and `npm ci`. Type-checks the Bombadil spec in tests/bombadil.
check-bombadil:
	npm run check:bombadil

# Needs Playwright browsers (npx playwright install chromium webkit) and Go.
# Runs the viewer tests and the editor tests, which start infergen edit.
test-ui:
	npm run test:ui

# Needs Playwright's Chromium and Go. Lets Bombadil explore the editor on a
# throwaway copy of ruleset/bonus: BOMBADIL_ROUNDS rounds (default 1) of five
# minutes each, or pass Bombadil flags in ARGS, such as ARGS="--time-limit 20m".
# Local and on demand; CI does not run it.
test-bombadil:
	npm run test:bombadil -- $(ARGS)

generate:
	go generate ./...

fmt:
	gofmt -w .

help:
	@echo "check         check-go, check-viewer, check-editor, and check-bombadil (default)"
	@echo "check-go      format, tidy, vet, generator staleness, race tests"
	@echo "check-viewer  type-check and verify the viewer bundle"
	@echo "check-editor  type-check, verify the bundle, and unit-test the editor page"
	@echo "check-bombadil type-check the Bombadil spec"
	@echo "test-ui       Playwright tests for the viewer and the editor (needs browsers)"
	@echo "test-bombadil let Bombadil explore the editor (needs Chromium; local, on demand)"
	@echo "generate      run go generate ./..."
	@echo "fmt           format Go files"
