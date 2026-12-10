package generate

import "go/types"

// Values of Report.TypeKinds: what kind of Go value a fact holds. A pointer
// has the kind of what it points to, because a ruleset uses one for a fact
// that may be absent. The editor draws one icon per kind.
const (
	TypeStruct    = "struct"
	TypeString    = "string"
	TypeNumber    = "number"
	TypeBool      = "bool"
	TypeTime      = "time" // time.Time and time.Duration
	TypeSlice     = "slice"
	TypeMap       = "map"
	TypeFunc      = "func"
	TypeInterface = "interface"
)

// typeKind returns the kind of t, or "" for a type no kind describes, such as
// a channel. time.Time and time.Duration are recognised by name before their
// underlying struct and int64 are.
func typeKind(t types.Type) string {
	for range 8 {
		t = types.Unalias(t)
		if pointer, ok := t.(*types.Pointer); ok {
			t = pointer.Elem()
			continue
		}
		if named, ok := t.(*types.Named); ok {
			obj := named.Obj()
			if obj.Pkg() != nil && obj.Pkg().Path() == "time" && (obj.Name() == "Time" || obj.Name() == "Duration") {
				return TypeTime
			}
		}
		switch u := t.Underlying().(type) {
		case *types.Pointer:
			t = u.Elem()
			continue
		case *types.Basic:
			switch info := u.Info(); {
			case info&types.IsBoolean != 0:
				return TypeBool
			case info&types.IsString != 0:
				return TypeString
			case info&types.IsNumeric != 0:
				return TypeNumber
			}
		case *types.Struct:
			return TypeStruct
		case *types.Slice, *types.Array:
			return TypeSlice
		case *types.Map:
			return TypeMap
		case *types.Signature:
			return TypeFunc
		case *types.Interface:
			return TypeInterface
		}
		return ""
	}
	return ""
}

// typeKinds returns the kind of every fact whose type is known, by fact name:
// the producer's type, or for a fact nothing produces, the first reader's,
// then the output field's. A fact of no kind is left out.
func (c *compiler) typeKinds() map[string]string {
	kinds := make(map[string]string)
	add := func(f fact) {
		if _, done := kinds[f.name]; done || f.name == "" || f.typ == nil {
			return
		}
		if kind := typeKind(f.typ); kind != "" {
			kinds[f.name] = kind
		}
	}
	for _, name := range sortedFactNames(c.facts) {
		add(c.facts[name])
	}
	for _, r := range c.rules {
		for _, input := range r.inputs {
			add(input)
		}
	}
	for _, output := range c.outputs {
		add(output.fact)
	}
	return kinds
}
