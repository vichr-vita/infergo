package source

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/vichr-vita/infergo/internal/edit/protocol"
)

// returnsPrelude starts every rule file of TestResultEditsKeepReturns.
const returnsPrelude = `package rules

import "errors"

var _ = errors.New

func helper(a int) (int, error) { return a, nil }

`

// TestResultEditsKeepReturns adds and removes results of rules with written
// bodies, and checks the returns that can be updated mechanically are, the
// others are left alone and counted in the note, and the module compiles
// exactly when the note is empty.
func TestResultEditsKeepReturns(t *testing.T) {
	tests := []struct {
		name string
		rule string // the rule's source before the edit
		op   protocol.Op
		want string // the rule's source after the edit
		note string
	}{
		{
			name: "add to one return",
			rule: "// Good says whether the score is high enough.\nfunc Good(score uint8) (good bool) {\n\treturn score >= 3\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Good", Fact: "res0", Type: "bool"},
			want: "// Good says whether the score is high enough.\nfunc Good(score uint8) (good bool, res0 bool) {\n\treturn score >= 3, res0\n}\n",
		},
		{
			name: "add to returns in branches before an error",
			rule: "// Branchy has several returns.\nfunc Branchy(a int) (total int, err error) {\n\tif a < 0 {\n\t\treturn 0, errors.New(\"negative\")\n\t}\n\tswitch a {\n\tcase 1:\n\t\treturn 1, nil\n\t}\n\treturn a, nil\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Branchy", Fact: "extra", Type: "bool"},
			want: "// Branchy has several returns.\nfunc Branchy(a int) (total int, extra bool, err error) {\n\tif a < 0 {\n\t\treturn 0, extra, errors.New(\"negative\")\n\t}\n\tswitch a {\n\tcase 1:\n\t\treturn 1, extra, nil\n\t}\n\treturn a, extra, nil\n}\n",
		},
		{
			name: "add keeps a bare return and the comments",
			rule: "// Bare mixes returns.\nfunc Bare(a int) (total int) {\n\t// Negative inputs give zero.\n\tif a < 0 {\n\t\treturn // zero\n\t}\n\ttotal = a\n\treturn total\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Bare", Fact: "extra", Type: "int"},
			want: "// Bare mixes returns.\nfunc Bare(a int) (total int, extra int) {\n\t// Negative inputs give zero.\n\tif a < 0 {\n\t\treturn // zero\n\t}\n\ttotal = a\n\treturn total, extra\n}\n",
		},
		{
			name: "add leaves a function literal alone",
			rule: "// Lit has a nested function.\nfunc Lit(a int) (total int) {\n\tdouble := func() int {\n\t\treturn a * 2\n\t}\n\treturn double()\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Lit", Fact: "extra", Type: "int"},
			want: "// Lit has a nested function.\nfunc Lit(a int) (total int, extra int) {\n\tdouble := func() int {\n\t\treturn a * 2\n\t}\n\treturn double(), extra\n}\n",
		},
		{
			name: "add to a grouped result",
			rule: "// Group has grouped results.\nfunc Group(a int) (p, q int, err error) {\n\treturn a, a, nil\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Group", Fact: "r", Type: "int"},
			want: "// Group has grouped results.\nfunc Group(a int) (p, q, r int, err error) {\n\treturn a, a, r, nil\n}\n",
		},
		{
			name: "add to a rule with no results",
			rule: "// Nothing has no results.\nfunc Nothing(a int) {\n\tif a < 0 {\n\t\treturn\n\t}\n\treturn\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Nothing", Fact: "extra", Type: "int"},
			want: "// Nothing has no results.\nfunc Nothing(a int) (extra int) {\n\tif a < 0 {\n\t\treturn\n\t}\n\treturn\n}\n",
		},
		{
			name: "add leaves a multi-value call and says so",
			rule: "// Forward returns a call.\nfunc Forward(a int) (total int, err error) {\n\tif a < 0 {\n\t\treturn 0, nil\n\t}\n\treturn helper(a)\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Forward", Fact: "extra", Type: "bool"},
			want: "// Forward returns a call.\nfunc Forward(a int) (total int, extra bool, err error) {\n\tif a < 0 {\n\t\treturn 0, extra, nil\n\t}\n\treturn helper(a)\n}\n",
			note: "1 return in the body needs updating",
		},
		{
			name: "add leaves returns when the body already uses the name",
			rule: "// Taken has a local called extra.\nfunc Taken(a int) (total int) {\n\textra := a + 1\n\tif a < 0 {\n\t\treturn extra\n\t}\n\treturn a\n}\n",
			op:   protocol.Op{Op: "add_produce", Rule: "Taken", Fact: "extra", Type: "int"},
			want: "// Taken has a local called extra.\nfunc Taken(a int) (total int, extra int) {\n\textra := a + 1\n\tif a < 0 {\n\t\treturn extra\n\t}\n\treturn a\n}\n",
			note: "2 returns in the body need updating",
		},
		{
			name: "remove an identifier",
			rule: "// Pair returns two facts.\nfunc Pair(a, b int) (x, y int) {\n\treturn a, b\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Pair", Fact: "x"},
			want: "// Pair returns two facts.\nfunc Pair(a, b int) (y int) {\n\treturn b\n}\n",
		},
		{
			name: "remove a literal and the last result",
			rule: "// Pair returns two facts.\nfunc Pair(a int) (x int, ok bool) {\n\tif a < 0 {\n\t\treturn 0, false\n\t}\n\treturn a, true\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Pair", Fact: "ok"},
			want: "// Pair returns two facts.\nfunc Pair(a int) (x int) {\n\tif a < 0 {\n\t\treturn 0\n\t}\n\treturn a\n}\n",
		},
		{
			name: "remove the only result",
			rule: "// Solo has one result.\nfunc Solo(a int) (x int) {\n\tif a < 0 {\n\t\treturn 1\n\t}\n\treturn\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Solo", Fact: "x"},
			want: "// Solo has one result.\nfunc Solo(a int) {\n\tif a < 0 {\n\t\treturn\n\t}\n\treturn\n}\n",
		},
		{
			name: "remove leaves a call and says so",
			rule: "// Calls computes a fact with a call.\nfunc Calls(a int) (x int, y int) {\n\tif a < 0 {\n\t\treturn 0, 0\n\t}\n\treturn a, len(errors.New(\"x\").Error())\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Calls", Fact: "y"},
			want: "// Calls computes a fact with a call.\nfunc Calls(a int) (x int) {\n\tif a < 0 {\n\t\treturn 0\n\t}\n\treturn a, len(errors.New(\"x\").Error())\n}\n",
			note: "1 return in the body needs updating",
		},
		{
			name: "remove leaves a local that only the return reads",
			rule: "// Local computes y into a variable.\nfunc Local(a int) (x int, y int) {\n\tv := a * 2\n\treturn a, v\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Local", Fact: "y"},
			want: "// Local computes y into a variable.\nfunc Local(a int) (x int) {\n\tv := a * 2\n\treturn a, v\n}\n",
			note: "1 return in the body needs updating",
		},
		{
			name: "remove drops a local that something else reads",
			rule: "// Local computes y into a variable.\nfunc Local(a int) (x int, y int) {\n\tv := a * 2\n\tw := v + 1\n\treturn w, v\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Local", Fact: "y"},
			want: "// Local computes y into a variable.\nfunc Local(a int) (x int) {\n\tv := a * 2\n\tw := v + 1\n\treturn w\n}\n",
		},
		{
			name: "remove leaves a return with a comment in the way",
			rule: "// Noted explains its return.\nfunc Noted(a int) (x int, y int) {\n\treturn a, // why\n\t\t1\n}\n",
			op:   protocol.Op{Op: "remove_produce", Rule: "Noted", Fact: "y"},
			want: "// Noted explains its return.\nfunc Noted(a int) (x int) {\n\treturn a, // why\n\t\t1\n}\n",
			note: "1 return in the body needs updating",
		},
	}
	config := Config{RuleFiles: []string{"rules.go"}, Inputs: "In", Outputs: "Out"}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			dir := tempModule(t, map[string]string{
				"rules.go": returnsPrelude + test.rule,
				"facts.go": "package rules\n\ntype In struct{}\n\ntype Out struct{}\n",
			})
			files, _ := loadDir(t, dir)
			compiles(t, dir, "before the edit")
			result, err := Apply(files, config, test.op)
			if err != nil {
				t.Fatal(err)
			}
			checkRewrite(t, files, result)
			if result.Note != test.note {
				t.Errorf("note = %q, want %q", result.Note, test.note)
			}
			if got := string(result.Files["rules.go"]); got != returnsPrelude+test.want {
				t.Fatalf("rules.go after the edit:\n%s\nwant:\n%s", got, returnsPrelude+test.want)
			}
			if err := os.WriteFile(filepath.Join(dir, "rules.go"), result.Files["rules.go"], 0o644); err != nil {
				t.Fatal(err)
			}
			if test.note == "" {
				compiles(t, dir, "after "+test.op.Op)
			} else if build(dir) == nil {
				t.Errorf("the package compiles although the note says the body needs updating")
			}
		})
	}
}

// build runs go build in dir and returns its failure with the compiler's
// output.
func build(dir string) error {
	command := exec.Command("go", "build", "./...")
	command.Dir, command.Env = dir, goEnv()
	if output, err := command.CombinedOutput(); err != nil {
		return &buildError{err: err, output: output}
	}
	return nil
}

type buildError struct {
	err    error
	output []byte
}

func (e *buildError) Error() string { return e.err.Error() + "\n" + string(e.output) }

// compiles fails the test if the module in dir does not build.
func compiles(t *testing.T, dir, when string) {
	t.Helper()
	if err := build(dir); err != nil {
		t.Fatalf("the package does not compile %s: %v", when, err)
	}
}
