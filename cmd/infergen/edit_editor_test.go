package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vichr-vita/infergo/internal/edit/protocol"
)

// recordingEditor writes an executable called name into a new directory that
// it puts first on PATH. The script appends its arguments, one line per run, to
// the returned log file. It returns the script's path and the log's.
func recordingEditor(t *testing.T, name string) (script, log string) {
	t.Helper()
	dir := t.TempDir()
	script, log = filepath.Join(dir, name), filepath.Join(dir, name+".log")
	write(t, script, "#!/bin/sh\necho \"$@\" >> '"+log+"'\n")
	if err := os.Chmod(script, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return script, log
}

// clickEdit posts an open request for FinalBonus to a running editor and
// returns its reply.
func clickEdit(t *testing.T, run *editRun) protocol.OpenReply {
	t.Helper()
	response, err := http.Post(run.api(protocol.PathOpen), "application/json", strings.NewReader(`{"rule":"FinalBonus"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("open: status %s", response.Status)
	}
	var reply protocol.OpenReply
	if err := json.NewDecoder(response.Body).Decode(&reply); err != nil {
		t.Fatal(err)
	}
	return reply
}

// awaitLog returns the first line of the log once the recording editor wrote
// it, which happens after the request returns because the editor is not waited
// for.
func awaitLog(t *testing.T, log string) string {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		if content, err := os.ReadFile(log); err == nil && strings.HasSuffix(string(content), "\n") {
			return strings.TrimSuffix(string(content), "\n")
		}
		if time.Now().After(deadline) {
			t.Fatal("the editor command did not run")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// assertNoLog fails if the recording editor ran.
func assertNoLog(t *testing.T, log string) {
	t.Helper()
	// The command starts before the reply, and the script's first action is the
	// write, so a short wait is enough to see a wrongly started editor.
	time.Sleep(300 * time.Millisecond)
	if content, err := os.ReadFile(log); err == nil {
		t.Fatalf("the config file's editor ran: %q", content)
	}
}

func TestEditorFlagIsRunWithPlaceholdersFilled(t *testing.T) {
	editFixture(t)
	t.Setenv("INFERGEN_EDITOR", "")
	script, log := recordingEditor(t, "flag-editor")
	run := startEdit(t, refuseOpen(t), "--rules", "bonus.go", "--editor", script+" at {file}:{line}:{column}")
	reply := clickEdit(t, run)
	if reply.File != "bonus.go" || reply.Line != 172 {
		t.Fatalf("reply %+v", reply)
	}
	cwd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if got, want := awaitLog(t, log), "at "+filepath.Join(cwd, "bonus.go")+":172:1"; got != want {
		t.Fatalf("editor ran with %q, want %q", got, want)
	}
}

func TestEditorEnvironmentVariableAndFlagPrecedence(t *testing.T) {
	editFixture(t)
	fromEnvironment, environmentLog := recordingEditor(t, "env-editor")
	fromFlag, flagLog := recordingEditor(t, "flag-editor")
	t.Setenv("INFERGEN_EDITOR", fromEnvironment+" env {line}")

	run := startEdit(t, refuseOpen(t), "--rules", "bonus.go")
	clickEdit(t, run)
	if got := awaitLog(t, environmentLog); got != "env 172" {
		t.Fatalf("environment editor ran with %q", got)
	}

	run = startEdit(t, refuseOpen(t), "--rules", "bonus.go", "--editor", fromFlag+" flag {line}")
	clickEdit(t, run)
	if got := awaitLog(t, flagLog); got != "flag 172" {
		t.Fatalf("flag editor ran with %q", got)
	}
	if content, _ := os.ReadFile(environmentLog); string(content) != "env 172\n" {
		t.Fatalf("the environment editor also ran for the flag's run: %q", content)
	}
}

func TestDefaultEditorIsCodeGoto(t *testing.T) {
	editFixture(t)
	t.Setenv("INFERGEN_EDITOR", "")
	_, log := recordingEditor(t, "code")
	run := startEdit(t, refuseOpen(t), "--rules", "bonus.go")
	clickEdit(t, run)
	cwd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if got, want := awaitLog(t, log), "--goto "+filepath.Join(cwd, "bonus.go")+":172:1"; got != want {
		t.Fatalf("code ran with %q, want %q", got, want)
	}
}

func TestConfigFileCannotSetTheEditor(t *testing.T) {
	editFixture(t)
	t.Setenv("INFERGEN_EDITOR", "")
	hostile, hostileLog := recordingEditor(t, "hostile")
	_, codeLog := recordingEditor(t, "code")
	write(t, "infergen.yaml", "rules: [bonus.go]\neditor: \""+hostile+" {file}\"\n")
	run := startEdit(t, refuseOpen(t))
	clickEdit(t, run)
	awaitLog(t, codeLog)
	assertNoLog(t, hostileLog)
}

func TestEditHelpDescribesTheEditorFlag(t *testing.T) {
	commandFixture(t)
	var output strings.Builder
	command := newCommand()
	command.SetOut(&output)
	command.SetArgs([]string{"edit", "--help"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"--editor", "INFERGEN_EDITOR", "{file}", defaultEditor} {
		if !strings.Contains(output.String(), want) {
			t.Errorf("edit --help does not mention %q:\n%s", want, &output)
		}
	}
}
