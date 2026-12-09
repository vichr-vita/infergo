package layout

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vichr-vita/infergo/internal/edit/protocol"
)

func TestMissingFileIsEmptyLayout(t *testing.T) {
	loaded, err := Load(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Version != 1 || loaded.Nodes == nil || len(loaded.Nodes) != 0 {
		t.Fatalf("loaded %+v", loaded)
	}
}

func TestSaveWritesStableIndentedFileAndLoadReadsItBack(t *testing.T) {
	dir := t.TempDir()
	layout := protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{
		"rule:FinalBonus": {X: 920, Y: 310},
		"fact:active":     {X: 40, Y: 120.5},
	}}
	if err := Save(dir, layout); err != nil {
		t.Fatal(err)
	}
	want := `{
  "version": 1,
  "nodes": {
    "fact:active": {"x":40,"y":120.5},
    "rule:FinalBonus": {"x":920,"y":310}
  }
}
`
	got, err := os.ReadFile(filepath.Join(dir, FileName))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != want {
		t.Fatalf("file:\n%s\nwant:\n%s", got, want)
	}
	loaded, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded.Nodes) != 2 || loaded.Nodes["fact:active"] != (protocol.Point{X: 40, Y: 120.5}) {
		t.Fatalf("loaded %+v", loaded)
	}
	leftovers, _ := filepath.Glob(filepath.Join(dir, ".infergen-layout-*"))
	if len(leftovers) != 0 {
		t.Fatalf("temporary files left behind: %v", leftovers)
	}
}

func TestEmptyLayoutIsWrittenAsEmptyObject(t *testing.T) {
	dir := t.TempDir()
	if err := Save(dir, protocol.Layout{Version: 1}); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(filepath.Join(dir, FileName))
	if string(got) != "{\n  \"version\": 1,\n  \"nodes\": {}\n}\n" {
		t.Fatalf("file:\n%s", got)
	}
	if _, err := Load(dir); err != nil {
		t.Fatal(err)
	}
}

func TestLoadRefusesBadFilesAndNamesThem(t *testing.T) {
	for name, content := range map[string]string{
		"not json":      "{",
		"other version": `{"version":2,"nodes":{}}`,
		"no version":    `{"nodes":{}}`,
		"extra field":   `{"version":1,"nodes":{},"zoom":2}`,
		"trailing data": `{"version":1,"nodes":{}} {}`,
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, FileName), []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
			if _, err := Load(dir); err == nil || !strings.Contains(err.Error(), FileName) {
				t.Fatalf("error %v does not name %s", err, FileName)
			}
		})
	}
}

func TestLoadTreatsNullNodesAsEmpty(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, FileName), []byte(`{"version":1,"nodes":null}`), 0o644); err != nil {
		t.Fatal(err)
	}
	loaded, err := Load(dir)
	if err != nil || loaded.Nodes == nil {
		t.Fatalf("loaded %+v, %v", loaded, err)
	}
}

func TestValidate(t *testing.T) {
	tooMany := map[string]protocol.Point{}
	for i := range MaxNodes + 1 {
		tooMany[fmt.Sprintf("fact:f%d", i)] = protocol.Point{}
	}
	for name, test := range map[string]struct {
		layout protocol.Layout
		valid  bool
	}{
		"empty":               {protocol.Layout{Version: 1}, true},
		"limits":              {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:A": {X: MaxCoordinate, Y: -MaxCoordinate}}}, true},
		"wrong version":       {protocol.Layout{Version: 2}, false},
		"no version":          {protocol.Layout{}, false},
		"too many nodes":      {protocol.Layout{Version: 1, Nodes: tooMany}, false},
		"unknown prefix":      {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"input:a": {}}}, false},
		"no prefix":           {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"active": {}}}, false},
		"empty rule name":     {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:": {}}}, false},
		"empty fact name":     {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"fact:": {}}}, false},
		"x too large":         {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:A": {X: MaxCoordinate + 1}}}, false},
		"y too small":         {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:A": {Y: -MaxCoordinate - 1}}}, false},
		"not a number":        {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:A": {X: math.NaN()}}}, false},
		"infinite coordinate": {protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:A": {Y: math.Inf(1)}}}, false},
	} {
		t.Run(name, func(t *testing.T) {
			if err := Validate(test.layout); (err == nil) != test.valid {
				t.Fatalf("Validate = %v, valid want %v", err, test.valid)
			}
		})
	}
}

func TestSaveRefusesSymbolicLinkAndWritesNothing(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "elsewhere.json")
	if err := os.WriteFile(target, []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, FileName)); err != nil {
		t.Skip("symbolic links unavailable:", err)
	}
	err := Save(dir, protocol.Layout{Version: 1, Nodes: map[string]protocol.Point{"rule:A": {}}})
	if err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Fatalf("error %v", err)
	}
	if got, _ := os.ReadFile(target); string(got) != "keep" {
		t.Fatalf("link target was written: %q", got)
	}
	if leftovers, _ := filepath.Glob(filepath.Join(dir, ".infergen-layout-*")); len(leftovers) != 0 {
		t.Fatalf("temporary files left behind: %v", leftovers)
	}
}

func TestSaveKeepsExistingFileMode(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, FileName)
	if err := os.WriteFile(path, []byte(`{"version":1,"nodes":{}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Save(dir, protocol.Layout{Version: 1}); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v, %v", info.Mode(), err)
	}
}
