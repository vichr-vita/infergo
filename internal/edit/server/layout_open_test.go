package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/vichr-vita/infergo/internal/edit/layout"
	"github.com/vichr-vita/infergo/internal/edit/protocol"
)

// send makes a request with the token and an optional body, decodes the reply
// into reply, and returns the response with its body closed.
func (s *testServer) send(t *testing.T, method, path, body string, reply any) *http.Response {
	t.Helper()
	request, err := http.NewRequest(method, s.api(path), strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if reply != nil {
		if err := json.Unmarshal(data, reply); err != nil {
			t.Fatalf("%s %s: reply %q is not JSON: %v", method, path, data, err)
		}
	}
	return response
}

// lineOf returns the 1-based line of the first line in the file that contains
// text.
func lineOf(t *testing.T, path, text string) int {
	t.Helper()
	for i, line := range strings.Split(readFile(t, path), "\n") {
		if strings.Contains(line, text) {
			return i + 1
		}
	}
	t.Fatalf("%s has no line containing %q", path, text)
	return 0
}

func TestLayoutReadsEmptyThenSavesAndReadsBack(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	var empty protocol.Layout
	if response := s.send(t, http.MethodGet, protocol.PathLayout, "", &empty); response.StatusCode != http.StatusOK || empty.Version != 1 {
		t.Fatalf("GET without a file: %d %+v", response.StatusCode, empty)
	}
	raw, err := json.Marshal(empty)
	if err != nil || string(raw) != `{"version":1,"nodes":{}}` {
		t.Fatalf("empty layout encodes as %s, %v", raw, err)
	}

	body := `{"version":1,"nodes":{"fact:active":{"x":40,"y":120},"rule:FinalBonus":{"x":920,"y":310}}}`
	var saved map[string]any
	if response := s.send(t, http.MethodPut, protocol.PathLayout, body, &saved); response.StatusCode != http.StatusOK || len(saved) != 0 {
		t.Fatalf("PUT: %d %v", response.StatusCode, saved)
	}
	file := readFile(t, filepath.Join(s.dir, layout.FileName))
	if !strings.Contains(file, "\"fact:active\": {\"x\":40,\"y\":120},\n") || !strings.HasSuffix(file, "}\n") {
		t.Fatalf("file on disk:\n%s", file)
	}
	var read protocol.Layout
	s.send(t, http.MethodGet, protocol.PathLayout, "", &read)
	if want := (protocol.Point{X: 920, Y: 310}); read.Nodes["rule:FinalBonus"] != want || len(read.Nodes) != 2 {
		t.Fatalf("GET after PUT: %+v", read)
	}
}

func TestLayoutRefusesBadBodiesAndWritesNothing(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	for name, body := range map[string]string{
		"not json":      `{`,
		"unknown field": `{"version":1,"nodes":{},"zoom":2}`,
		"wrong version": `{"version":2,"nodes":{}}`,
		"bad key":       `{"version":1,"nodes":{"input:a":{"x":0,"y":0}}}`,
		"empty name":    `{"version":1,"nodes":{"rule:":{"x":0,"y":0}}}`,
		"out of range":  `{"version":1,"nodes":{"rule:A":{"x":1000001,"y":0}}}`,
	} {
		var reply protocol.ErrorReply
		if response := s.send(t, http.MethodPut, protocol.PathLayout, body, &reply); response.StatusCode != http.StatusBadRequest || reply.Error == "" {
			t.Errorf("%s: status %d, %+v", name, response.StatusCode, reply)
		}
	}
	if _, err := os.Stat(filepath.Join(s.dir, layout.FileName)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a refused layout was written: %v", err)
	}
}

func TestLayoutRefusesTooManyNodes(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	var body strings.Builder
	body.WriteString(`{"version":1,"nodes":{`)
	for i := 0; i <= layout.MaxNodes; i++ {
		if i > 0 {
			body.WriteByte(',')
		}
		body.WriteString(strconv.Quote("fact:f"+strconv.Itoa(i)) + `:{"x":0,"y":0}`)
	}
	body.WriteString(`}}`)
	var reply protocol.ErrorReply
	if response := s.send(t, http.MethodPut, protocol.PathLayout, body.String(), &reply); response.StatusCode != http.StatusBadRequest {
		t.Fatalf("status %d, %+v", response.StatusCode, reply)
	}
}

func TestLayoutUnreadableFileIsAnErrorNamingIt(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	writeFile(t, filepath.Join(s.dir, layout.FileName), "not json")
	var reply protocol.ErrorReply
	if response := s.send(t, http.MethodGet, protocol.PathLayout, "", &reply); response.StatusCode != http.StatusInternalServerError || !strings.Contains(reply.Error, layout.FileName) {
		t.Fatalf("status %d, %+v", response.StatusCode, reply)
	}
}

func TestLayoutWriteThroughSymbolicLinkIsRefused(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	target := filepath.Join(t.TempDir(), "elsewhere.json")
	writeFile(t, target, `{"version":1,"nodes":{}}`)
	if err := os.Symlink(target, filepath.Join(s.dir, layout.FileName)); err != nil {
		t.Skip("symbolic links unavailable:", err)
	}
	var reply protocol.ErrorReply
	body := `{"version":1,"nodes":{"rule:A":{"x":1,"y":2}}}`
	if response := s.send(t, http.MethodPut, protocol.PathLayout, body, &reply); response.StatusCode != http.StatusInternalServerError || !strings.Contains(reply.Error, "symbolic link") {
		t.Fatalf("status %d, %+v", response.StatusCode, reply)
	}
	if readFile(t, target) != `{"version":1,"nodes":{}}` {
		t.Fatal("the link target was written")
	}
}

func TestLayoutAndOpenNeedTheToken(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	s.srv.startEditor = func([]string, string) error {
		t.Error("an unauthenticated request started the editor")
		return nil
	}
	for _, test := range []struct{ method, path, body string }{
		{http.MethodGet, protocol.PathLayout, ""},
		{http.MethodPut, protocol.PathLayout, `{"version":1,"nodes":{}}`},
		{http.MethodPost, protocol.PathOpen, `{"rule":"FinalBonus"}`},
	} {
		request, err := http.NewRequest(test.method, s.base+test.path, strings.NewReader(test.body))
		if err != nil {
			t.Fatal(err)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != http.StatusUnauthorized {
			t.Errorf("%s %s without a token: status %d", test.method, test.path, response.StatusCode)
		}
	}
	if _, err := os.Stat(filepath.Join(s.dir, layout.FileName)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a request without the token wrote the layout: %v", err)
	}
}

func TestLayoutPutIsRefusedCrossOrigin(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	request, err := http.NewRequest(http.MethodPut, s.api(protocol.PathLayout), strings.NewReader(`{"version":1,"nodes":{}}`))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Sec-Fetch-Site", "cross-site")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("status %d, want 403", response.StatusCode)
	}
	if _, err := os.Stat(filepath.Join(s.dir, layout.FileName)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a cross-origin request wrote the layout: %v", err)
	}
}

func TestMethodNotAllowedListsTheAllowedMethods(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	for _, test := range []struct{ method, path, allow string }{
		{http.MethodPost, protocol.PathLayout, "GET, PUT"},
		{http.MethodDelete, protocol.PathLayout, "GET, PUT"},
		{http.MethodGet, protocol.PathOpen, "POST"},
		{http.MethodGet, protocol.PathApply, "POST"},
	} {
		var reply protocol.ErrorReply
		response := s.send(t, test.method, test.path, "", &reply)
		if response.StatusCode != http.StatusMethodNotAllowed || response.Header.Get("Allow") != test.allow || reply.Error == "" {
			t.Errorf("%s %s: status %d, Allow %q, %+v", test.method, test.path, response.StatusCode, response.Header.Get("Allow"), reply)
		}
	}
}

// launched records the commands a server would have started.
type launched struct {
	mu       sync.Mutex
	commands [][]string
	dirs     []string
}

// record is a startEditor replacement that remembers each command and
// returns err.
func (l *launched) record(err error) func([]string, string) error {
	return func(argv []string, dir string) error {
		l.mu.Lock()
		defer l.mu.Unlock()
		l.commands = append(l.commands, argv)
		l.dirs = append(l.dirs, dir)
		return err
	}
}

func TestOpenStartsTheEditorAtTheRuleFactOrItsProducer(t *testing.T) {
	dir := bonusModule(t)
	s := start(t, dir, fakeCheck(new(atomic.Int32)))
	s.srv.editor = "ed --at {file}:{line}:{column} {line}"
	var started launched
	s.srv.startEditor = started.record(nil)

	factsFile := filepath.Join(dir, "facts.go")
	outputLine := lineOf(t, factsFile, "FinalBonusCents ")
	for _, test := range []struct {
		name string
		body string
		want protocol.OpenReply
		path string
	}{
		{"rule", `{"rule":"FinalBonus"}`, protocol.OpenReply{File: "bonus.go", Line: 172}, "bonus.go"},
		{"input fact", `{"fact":"active"}`, protocol.OpenReply{File: "facts.go", Line: lineOf(t, factsFile, "Active ")}, "facts.go"},
		{"output fact", `{"fact":"finalBonusCents"}`, protocol.OpenReply{File: "facts.go", Line: outputLine}, "facts.go"},
		{"derived fact", `{"fact":"financeRequired"}`, protocol.OpenReply{File: "bonus.go", Line: lineOf(t, filepath.Join(dir, "bonus.go"), "func FinanceRequired")}, "bonus.go"},
	} {
		var reply protocol.OpenReply
		if response := s.send(t, http.MethodPost, protocol.PathOpen, test.body, &reply); response.StatusCode != http.StatusOK || reply != test.want {
			t.Fatalf("%s: status %d, %+v, want %+v", test.name, response.StatusCode, reply, test.want)
		}
		last := started.commands[len(started.commands)-1]
		line := strconv.Itoa(test.want.Line)
		want := []string{"ed", "--at", filepath.Join(dir, test.path) + ":" + line + ":1", line}
		if !reflect.DeepEqual(last, want) {
			t.Errorf("%s: started %q, want %q", test.name, last, want)
		}
		if got := started.dirs[len(started.dirs)-1]; got != dir {
			t.Errorf("%s: working directory %q, want %q", test.name, got, dir)
		}
	}
}

func TestOpenKeepsAPathWithSpacesAsOneArgument(t *testing.T) {
	dir := filepath.Join(bonusModule(t), "my rules")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"go.mod", "bonus.go", "facts.go", "zz_infergo_gen.go"} {
		writeFile(t, filepath.Join(dir, name), readFile(t, filepath.Join(filepath.Dir(dir), name)))
	}
	s := start(t, dir, fakeCheck(new(atomic.Int32)))
	s.srv.editor = "zed {file}:{line}"
	var started launched
	s.srv.startEditor = started.record(nil)
	var reply protocol.OpenReply
	if response := s.send(t, http.MethodPost, protocol.PathOpen, `{"rule":"FinalBonus"}`, &reply); response.StatusCode != http.StatusOK {
		t.Fatalf("status %d", response.StatusCode)
	}
	want := []string{"zed", filepath.Join(dir, "bonus.go") + ":172"}
	if len(started.commands) != 1 || !reflect.DeepEqual(started.commands[0], want) {
		t.Fatalf("started %q, want %q", started.commands, want)
	}
}

func TestOpenRefusesWhatItCannotFind(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	var started launched
	s.srv.startEditor = started.record(nil)
	for _, body := range []string{`{"rule":"NoSuchRule"}`, `{"fact":"noSuchFact"}`} {
		var refusal protocol.Refusal
		if response := s.send(t, http.MethodPost, protocol.PathOpen, body, &refusal); response.StatusCode != protocol.RefusalStatus || refusal.Reason != protocol.ReasonNotFound || refusal.Message == "" {
			t.Errorf("%s: status %d, %+v", body, response.StatusCode, refusal)
		}
	}
	if len(started.commands) != 0 {
		t.Fatalf("started %q for names that do not exist", started.commands)
	}
}

func TestOpenRefusesBadBodies(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	s.srv.startEditor = func([]string, string) error {
		t.Error("a bad body started the editor")
		return nil
	}
	for name, body := range map[string]string{
		"empty object":  `{}`,
		"both":          `{"rule":"FinalBonus","fact":"active"}`,
		"empty name":    `{"rule":""}`,
		"unknown field": `{"path":"bonus.go"}`,
		"not json":      `rule`,
	} {
		var reply protocol.ErrorReply
		if response := s.send(t, http.MethodPost, protocol.PathOpen, body, &reply); response.StatusCode != http.StatusBadRequest || reply.Error == "" {
			t.Errorf("%s: status %d, %+v", name, response.StatusCode, reply)
		}
	}
}

func TestOpenReportsACommandThatCannotStart(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	s.srv.editor = "infergen-no-such-editor {file}"
	var reply protocol.ErrorReply
	response := s.send(t, http.MethodPost, protocol.PathOpen, `{"rule":"FinalBonus"}`, &reply)
	if response.StatusCode != http.StatusInternalServerError ||
		!strings.Contains(reply.Error, `could not start "infergen-no-such-editor"`) ||
		!strings.Contains(reply.Error, "executable file not found") ||
		!strings.Contains(reply.Error, "--editor") {
		t.Fatalf("status %d, %+v", response.StatusCode, reply)
	}
}

func TestOpenWithoutAnEditorCommandSaysHowToSetOne(t *testing.T) {
	s := start(t, bonusModule(t), fakeCheck(new(atomic.Int32)))
	s.srv.editor = "  "
	var reply protocol.ErrorReply
	if response := s.send(t, http.MethodPost, protocol.PathOpen, `{"rule":"FinalBonus"}`, &reply); response.StatusCode != http.StatusInternalServerError || !strings.Contains(reply.Error, "--editor") {
		t.Fatalf("status %d, %+v", response.StatusCode, reply)
	}
}

func TestStartProcessRunsInTheDirectoryWithoutWaiting(t *testing.T) {
	dir := t.TempDir()
	scripts := t.TempDir()
	release, report := filepath.Join(scripts, "release"), filepath.Join(scripts, "report")
	script := filepath.Join(scripts, "editor")
	// The editor reports its directory, then stays alive until released, so
	// startProcess returning at all shows that it does not wait.
	writeFile(t, script, "#!/bin/sh\npwd > \"$2.tmp\" && mv \"$2.tmp\" \"$2\"\nwhile [ ! -e \"$1\" ]; do sleep 0.05; done\n")
	if err := os.Chmod(script, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := startProcess([]string{script, release, report}, dir); err != nil {
		t.Fatal(err)
	}
	defer writeFile(t, release, "")
	deadline := time.Now().Add(10 * time.Second)
	for {
		if content, err := os.ReadFile(report); err == nil {
			want, _ := filepath.EvalSymlinks(dir)
			if got := strings.TrimSpace(string(content)); got != want {
				t.Fatalf("editor ran in %q, want %q", got, want)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the editor did not start")
		}
		time.Sleep(20 * time.Millisecond)
	}
}
