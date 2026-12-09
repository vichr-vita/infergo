package source

import (
	"fmt"
	"go/ast"
	"go/token"
)

// Adding or removing a result changes how many values each return statement in
// the body must list. The rewriter fixes the returns that list one expression
// per result, and counts the others so the receipt can say the body needs the
// user. It never touches a bare return, a return inside a function literal, or
// anything else in the body.

// resultCount is the number of results a signature declares, counting each
// name in a grouped field.
func resultCount(results *ast.FieldList) int {
	if results == nil {
		return 0
	}
	n := 0
	for _, field := range results.List {
		n += max(1, len(field.Names))
	}
	return n
}

// resultSlot is the position among all results of the first name in the field
// at fieldIndex.
func resultSlot(results *ast.FieldList, fieldIndex int) int {
	n := 0
	for _, field := range results.List[:fieldIndex] {
		n += max(1, len(field.Names))
	}
	return n
}

// ownReturns lists the return statements of the rule's own body, leaving out
// those inside function literals.
func ownReturns(body *ast.BlockStmt) []*ast.ReturnStmt {
	if body == nil {
		return nil
	}
	var returns []*ast.ReturnStmt
	ast.Inspect(body, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.FuncLit:
			return false
		case *ast.ReturnStmt:
			returns = append(returns, n)
		}
		return true
	})
	return returns
}

// insertResultInReturns writes name, the new named result, at position slot in
// each return that lists one expression per result of the old signature, which
// had before results. A return it cannot update is left alone, and counts in
// e.staleReturns when it no longer fits the new signature.
func (e *edit) insertResultInReturns(r *rule, fe *fileEdit, slot, before int, name string) {
	// A body that already uses the name would give the new result a second
	// meaning in the returns.
	nameTaken := countUses(r.decl.Body, name) > 0
	stale := 0
	for _, ret := range ownReturns(r.decl.Body) {
		exprs := ret.Results
		if len(exprs) == 0 {
			continue
		}
		if nameTaken || len(exprs) != before {
			if len(exprs) != before+1 {
				stale++
			}
			continue
		}
		if slot < len(exprs) {
			at := r.file.offset(exprs[slot].Pos())
			fe.replace(at, at, name+", ")
		} else {
			at := r.file.offset(exprs[len(exprs)-1].End())
			fe.replace(at, at, ", "+name)
		}
	}
	e.staleReturns += stale
}

// dropResultFromReturns removes the expression at position slot from each
// return that lists one expression per result of the old signature, which had
// before results, when dropping it loses nothing: no call, receive, or function
// literal in it, no comment around it, and no local variable that it alone
// keeps in use. A return it cannot update is left alone, and counts in
// e.staleReturns when it no longer fits the new signature.
func (e *edit) dropResultFromReturns(r *rule, fe *fileEdit, slot, before int) {
	reads := countReads(r.decl.Body)
	stale := 0
	for _, ret := range ownReturns(r.decl.Body) {
		exprs := ret.Results
		if len(exprs) == 0 {
			continue
		}
		if len(exprs) != before {
			if len(exprs) != before-1 {
				stale++
			}
			continue
		}
		start, end := dropRange(r.file, ret, slot)
		if !harmlessToDrop(exprs[slot], r.decl.Body, reads) || r.file.commentIn(start, end) {
			stale++
			continue
		}
		fe.replace(start, end, "")
	}
	e.staleReturns += stale
}

// dropRange is the byte range to delete so that the expression at slot and one
// adjacent comma leave the return.
func dropRange(f *parsedFile, ret *ast.ReturnStmt, slot int) (int, int) {
	exprs := ret.Results
	switch {
	case len(exprs) == 1:
		return f.offset(ret.Return) + len("return"), f.offset(exprs[0].End())
	case slot < len(exprs)-1:
		return f.offset(exprs[slot].Pos()), f.offset(exprs[slot+1].Pos())
	default:
		return f.offset(exprs[slot-1].End()), f.offset(exprs[slot].End())
	}
}

// harmlessToDrop reports whether leaving expr out of a return loses no effect
// of the program: it has no call, receive, or function literal, and every
// local variable in it is read somewhere else in the body.
func harmlessToDrop(expr ast.Expr, body *ast.BlockStmt, reads map[*ast.Object]int) bool {
	harmless := true
	here := make(map[*ast.Object]int)
	ast.Inspect(expr, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.CallExpr, *ast.FuncLit:
			harmless = false
		case *ast.UnaryExpr:
			if n.Op == token.ARROW {
				harmless = false
			}
		case *ast.Ident:
			if n.Obj != nil {
				here[n.Obj]++
			}
		}
		return harmless
	})
	if !harmless {
		return false
	}
	for obj, count := range here {
		if declaredIn(obj, body) && reads[obj] <= count {
			return false
		}
	}
	return true
}

// declaredIn reports whether a local variable is declared inside body rather
// than in the signature or at package level.
func declaredIn(obj *ast.Object, body *ast.BlockStmt) bool {
	decl, ok := obj.Decl.(ast.Node)
	return ok && obj.Kind == ast.Var && body.Pos() <= decl.Pos() && decl.Pos() < body.End()
}

// countReads counts, per variable, the identifiers in the body that read it:
// every occurrence except its declaration and the left side of an assignment.
func countReads(body *ast.BlockStmt) map[*ast.Object]int {
	reads := make(map[*ast.Object]int)
	if body == nil {
		return reads
	}
	writes := make(map[*ast.Ident]bool)
	ast.Inspect(body, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.AssignStmt:
			for _, lhs := range n.Lhs {
				if id, ok := lhs.(*ast.Ident); ok {
					writes[id] = true
				}
			}
		case *ast.IncDecStmt:
			if id, ok := n.X.(*ast.Ident); ok {
				writes[id] = true
			}
		case *ast.Ident:
			if n.Obj != nil && !writes[n] && n.Obj.Pos() != n.Pos() {
				reads[n.Obj]++
			}
		}
		return true
	})
	return reads
}

// returnsNote says how many returns the edit left that the user has to fix, or
// "" when there are none.
func returnsNote(stale int) string {
	switch stale {
	case 0:
		return ""
	case 1:
		return "1 return in the body needs updating"
	}
	return fmt.Sprintf("%d returns in the body need updating", stale)
}
