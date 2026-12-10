package source

import (
	"go/ast"
	"go/token"

	"github.com/vichr-vita/infergo/internal/edit/protocol"
)

// timeTime and timeDuration stand in for TypeTime while named types resolve,
// because a type defined as one of them is not a time.
const timeTime, timeDuration = "time.Time", "time.Duration"

// basicKinds maps each predeclared type a fact can hold to its kind.
var basicKinds = map[string]string{
	"bool": protocol.TypeBool, "string": protocol.TypeString, "any": protocol.TypeInterface,
	"int": protocol.TypeNumber, "int8": protocol.TypeNumber, "int16": protocol.TypeNumber, "int32": protocol.TypeNumber, "int64": protocol.TypeNumber,
	"uint": protocol.TypeNumber, "uint8": protocol.TypeNumber, "uint16": protocol.TypeNumber, "uint32": protocol.TypeNumber, "uint64": protocol.TypeNumber,
	"uintptr": protocol.TypeNumber, "byte": protocol.TypeNumber, "rune": protocol.TypeNumber,
	"float32": protocol.TypeNumber, "float64": protocol.TypeNumber, "complex64": protocol.TypeNumber, "complex128": protocol.TypeNumber,
}

// namedTypes returns the kind of each type the package's non-test files
// declare, by name, as far as syntax shows it. A type defined by another
// package's type, such as `type Input = model.Anna`, has no kind here; the
// check supplies it.
func (rs *ruleset) namedTypes() map[string]string {
	type declared struct {
		expr  ast.Expr
		alias bool
		file  *parsedFile
	}
	specs := map[string]declared{}
	for _, p := range rs.paths {
		f := rs.files[p]
		if f.syntax == nil || f.isTest() || (rs.pkgName != "" && f.syntax.Name.Name != rs.pkgName) {
			continue
		}
		for _, decl := range f.syntax.Decls {
			gen, ok := decl.(*ast.GenDecl)
			if !ok || gen.Tok != token.TYPE || !f.complete(gen) {
				continue
			}
			for _, s := range gen.Specs {
				spec := s.(*ast.TypeSpec)
				specs[spec.Name.Name] = declared{spec.Type, spec.Assign.IsValid(), f}
			}
		}
	}
	kinds := map[string]string{}
	resolving := map[string]bool{}
	var named func(name string) string
	var kindOf func(expr ast.Expr, f *parsedFile) string
	named = func(name string) string {
		if kind, done := kinds[name]; done {
			return kind
		}
		spec, ok := specs[name]
		if !ok {
			return basicKinds[name]
		}
		if resolving[name] {
			return ""
		}
		resolving[name] = true
		kind := kindOf(spec.expr, spec.file)
		// A type defined as time.Time or time.Duration, not through a pointer,
		// is a new struct or integer type, as the compiler sees it.
		if _, pointer := ast.Unparen(spec.expr).(*ast.StarExpr); !spec.alias && !pointer {
			switch kind {
			case timeTime:
				kind = protocol.TypeStruct
			case timeDuration:
				kind = protocol.TypeNumber
			}
		}
		kinds[name] = kind
		return kind
	}
	kindOf = func(expr ast.Expr, f *parsedFile) string {
		switch e := expr.(type) {
		case *ast.Ident:
			return named(e.Name)
		case *ast.StarExpr:
			return kindOf(e.X, f)
		case *ast.ParenExpr:
			return kindOf(e.X, f)
		case *ast.IndexExpr:
			return kindOf(e.X, f)
		case *ast.IndexListExpr:
			return kindOf(e.X, f)
		case *ast.SelectorExpr:
			if x, ok := e.X.(*ast.Ident); ok && x.Name == f.importName("time") && (e.Sel.Name == "Time" || e.Sel.Name == "Duration") {
				return "time." + e.Sel.Name
			}
		case *ast.StructType:
			return protocol.TypeStruct
		case *ast.ArrayType:
			return protocol.TypeSlice
		case *ast.MapType:
			return protocol.TypeMap
		case *ast.FuncType:
			return protocol.TypeFunc
		case *ast.InterfaceType:
			return protocol.TypeInterface
		}
		return ""
	}
	for name := range specs {
		named(name)
	}
	for name, kind := range kinds {
		switch kind {
		case "":
			delete(kinds, name)
		case timeTime, timeDuration:
			kinds[name] = protocol.TypeTime
		}
	}
	return kinds
}
