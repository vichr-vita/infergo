// Package layout stores where the editor page puts each node, in
// infergo.layout.json beside the rule files. The file is optional and holds
// only positions, so deleting it loses nothing but the arrangement.
package layout

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/vichr-vita/infergo/internal/edit/protocol"
)

// FileName is the layout file in the ruleset directory. It is not called
// infergen.* because the generator reads infergen.json as a config file.
const FileName = "infergo.layout.json"

// Limits Validate enforces on what the page sends.
const (
	// MaxNodes bounds the number of positions in one layout.
	MaxNodes = 10_000
	// MaxCoordinate bounds the absolute value of x and y.
	MaxCoordinate = 1_000_000
)

// Node key prefixes: "rule:<id>" and "fact:<name>".
const (
	rulePrefix = "rule:"
	factPrefix = "fact:"
)

// Load reads the layout file in dir. A missing file is an empty layout. A file
// that is not valid JSON in the layout's shape, or that has another version, is
// an error naming the file, so that a hand edit is never overwritten silently.
func Load(dir string) (protocol.Layout, error) {
	path := filepath.Join(dir, FileName)
	content, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return protocol.Layout{Version: protocol.LayoutVersion, Nodes: map[string]protocol.Point{}}, nil
	}
	if err != nil {
		return protocol.Layout{}, fmt.Errorf("read %s: %w", path, err)
	}
	var layout protocol.Layout
	decoder := json.NewDecoder(bytes.NewReader(content))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&layout); err != nil {
		return protocol.Layout{}, fmt.Errorf("%s is not a valid layout file: %w", path, err)
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return protocol.Layout{}, fmt.Errorf("%s is not a valid layout file: unexpected data after the layout", path)
	}
	if layout.Version != protocol.LayoutVersion {
		return protocol.Layout{}, fmt.Errorf("%s has version %d, but this infergen reads only version %d", path, layout.Version, protocol.LayoutVersion)
	}
	if layout.Nodes == nil {
		layout.Nodes = map[string]protocol.Point{}
	}
	return layout, nil
}

// Validate reports why layout cannot be saved: another version, too many
// nodes, a key that is not "rule:<id>" or "fact:<name>", or a coordinate that
// is not finite or lies beyond MaxCoordinate.
func Validate(layout protocol.Layout) error {
	if layout.Version != protocol.LayoutVersion {
		return fmt.Errorf("layout version must be %d, got %d", protocol.LayoutVersion, layout.Version)
	}
	if len(layout.Nodes) > MaxNodes {
		return fmt.Errorf("layout has %d nodes, more than the limit of %d", len(layout.Nodes), MaxNodes)
	}
	for _, key := range slices.Sorted(maps.Keys(layout.Nodes)) {
		name, ok := strings.CutPrefix(key, rulePrefix)
		if !ok {
			name, ok = strings.CutPrefix(key, factPrefix)
		}
		if !ok || name == "" {
			return fmt.Errorf("layout key %q must be %q or %q followed by a name", key, rulePrefix+"<rule>", factPrefix+"<fact>")
		}
		point := layout.Nodes[key]
		for _, coordinate := range []float64{point.X, point.Y} {
			if math.IsNaN(coordinate) || math.IsInf(coordinate, 0) || math.Abs(coordinate) > MaxCoordinate {
				return fmt.Errorf("layout node %q has a coordinate outside ±%d", key, MaxCoordinate)
			}
		}
	}
	return nil
}

// Save validates layout and writes it to the layout file in dir through a
// temporary file in the same directory and a rename, so a reader sees the old
// file or the new one. It refuses to replace a symbolic link or any other file
// that is not a regular file, as the workspace does for rule files.
func Save(dir string, layout protocol.Layout) error {
	if err := Validate(layout); err != nil {
		return err
	}
	path := filepath.Join(dir, FileName)
	mode := os.FileMode(0o644)
	switch info, err := os.Lstat(path); {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return fmt.Errorf("write %s: %w", path, err)
	case !info.Mode().IsRegular():
		return fmt.Errorf("refusing to write %s, which is a symbolic link or not a regular file", path)
	default:
		mode = info.Mode().Perm()
	}
	temp, err := os.CreateTemp(dir, ".infergen-layout-*.tmp")
	if err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}
	_, err = temp.Write(encode(layout))
	if err == nil {
		err = temp.Chmod(mode)
	}
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(temp.Name(), path)
	}
	if err != nil {
		os.Remove(temp.Name())
		return fmt.Errorf("write %s: %w", path, err)
	}
	return nil
}

// encode renders layout for the file: indented, keys sorted, one node per line
// so that moving a node changes one line of a diff, and a trailing newline.
// The layout must have passed Validate, so every value encodes.
func encode(layout protocol.Layout) []byte {
	var out bytes.Buffer
	fmt.Fprintf(&out, "{\n  \"version\": %d,\n  \"nodes\": {", layout.Version)
	keys := slices.Sorted(maps.Keys(layout.Nodes))
	for i, key := range keys {
		name, _ := json.Marshal(key)
		point, _ := json.Marshal(layout.Nodes[key])
		if i > 0 {
			out.WriteByte(',')
		}
		fmt.Fprintf(&out, "\n    %s: %s", name, point)
	}
	if len(keys) > 0 {
		out.WriteString("\n  ")
	}
	out.WriteString("}\n}\n")
	return out.Bytes()
}
