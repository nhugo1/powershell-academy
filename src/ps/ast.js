// Reference: the node types produced by parser.js. (Documentation only.)
//
// Script          { statements: Statement[] }
// Assignment      { op: '=' | '+=' | ..., target: Variable|Member|Index, value: Pipeline }
// Pipeline        { elements: (Command | ExprElement)[] }
// Command         { name, args: Arg[], redirects, text }
//   Arg           { kind: 'param', name, value? }   -Name or -Name:value
//                 { kind: 'arg', value: Expr }      a positional value or a parameter's value
// ExprElement     { expr: Expr, text }              only allowed as the first pipeline element
//
// Expressions:
// Literal         { value, bare? }        bare = an unquoted word in argument mode
// ExpandableString{ parts: (string | Variable | SubExpression)[] }
// Variable        { name }
// Member          { target, name }        $_.Status
// MethodCall      { target, name, args }  'abc'.ToUpper()
// Index           { target, index }       $a[0]
// Unary           { op: '-not' | '-' | '+' | '-join' | '-split', operand }
// Binary          { op, left, right }     -eq, +, -and, ...
// Range           { from, to }            1..5
// ArrayLiteral    { items }               1, 2, 3
// Paren           { statement }           ( ... )
// SubExpression   { statements }          $( ... )
// ArrayExpression { statements }          @( ... )
// Hashtable       { entries: { key, value: Statement }[] }
// ScriptBlockExpr { script, text }        { $_.Status -eq 'Running' }
export {};
