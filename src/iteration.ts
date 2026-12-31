import { types } from "@babel/core";
import type { NodePath, PluginObj } from "@babel/core";

const ITERATORS: ReadonlyMap<string, string> = new Map([
  ["entries", "hostListEntries"],
  ["keys", "hostListKeys"],
  ["values", "hostListValues"],
]);

const COLLECTIONS: ReadonlyMap<string, string> = new Map([
  ["Map", "hostCreateMap"],
  ["Set", "hostCreateSet"],
]);

const createCall = (name: string, source: types.Expression) =>
  types.callExpression(types.identifier(name), [source]);

const isHostCall = (node: types.Node) =>
  types.isCallExpression(node) &&
  types.isIdentifier(node.callee) &&
  node.callee.name.startsWith("hostList");

function createListCall(source: types.Expression) {
  if (types.isArrayExpression(source) || isHostCall(source)) return source;

  if (
    types.isCallExpression(source) &&
    source.arguments.length === 0 &&
    types.isMemberExpression(source.callee) &&
    types.isIdentifier(source.callee.property) &&
    !source.callee.computed
  ) {
    const name = ITERATORS.get(source.callee.property.name);

    if (name !== undefined && types.isExpression(source.callee.object)) {
      return createCall(name, source.callee.object);
    }
  }

  return createCall("hostListItems", source);
}

function isGeneratorCall(path: NodePath<types.ForOfStatement | types.ForInStatement>) {
  const { right } = path.node;

  if (!types.isCallExpression(right) || !types.isIdentifier(right.callee)) return false;
  const made = path.scope.getBinding(right.callee.name)?.path.node;
  const value = types.isVariableDeclarator(made) ? made.init : made;

  return types.isFunction(value) && "generator" in value && value.generator;
}

// A parser on `moo` starts a loop on its lexer inside a loop on the same lexer. With a list of all the tokens, the inner loop would get none.
const isLexer = ({ node }: NodePath<types.ForOfStatement | types.ForInStatement>) =>
  types.isMemberExpression(node.right) &&
  types.isThisExpression(node.right.object) &&
  types.isIdentifier(node.right.property, { name: "lexer" });

function convertLoop(path: NodePath<types.ForOfStatement | types.ForInStatement>) {
  if (isGeneratorCall(path) || isLexer(path)) return;

  const { left, right, body } = path.node;
  const index = path.scope.generateUidIdentifier("index");
  const items = path.scope.generateUidIdentifier("items");
  const item = types.memberExpression(items, index, true);
  const [declared] = types.isVariableDeclaration(left) ? left.declarations : [];
  let first: types.Statement = types.emptyStatement();

  if (!types.isVariableDeclaration(left)) {
    first = types.expressionStatement(types.assignmentExpression("=", left, item));
  } else if (declared !== undefined) {
    first = types.variableDeclaration(left.kind, [types.variableDeclarator(declared.id, item)]);
  }

  path.replaceWith(
    types.forStatement(
      types.variableDeclaration("var", [
        types.variableDeclarator(index, types.numericLiteral(0)),
        types.variableDeclarator(
          items,
          types.isForInStatement(path.node)
            ? createCall("hostListNames", right)
            : createListCall(right),
        ),
      ]),
      types.binaryExpression("<", index, types.memberExpression(items, types.identifier("length"))),
      types.assignmentExpression("+=", index, types.numericLiteral(1)),
      types.blockStatement([first, body]),
    ),
  );
}

function hasArrayPattern(pattern: types.Node) {
  let isFound = false;

  types.traverseFast(pattern, (node) => {
    if (types.isArrayPattern(node)) isFound = true;
  });

  return isFound;
}

function convertParameters(path: NodePath<types.Function>) {
  const { params } = path.node;

  const moved = params.flatMap((param, position) => {
    const isDefault = types.isAssignmentPattern(param);
    const pattern = isDefault ? param.left : param;
    const isPattern = types.isArrayPattern(pattern) || types.isObjectPattern(pattern);

    if (!isPattern || !hasArrayPattern(pattern)) return [];

    const name = path.scope.generateUidIdentifier("value");

    params[position] = isDefault ? types.assignmentPattern(name, param.right) : name;

    return [types.variableDeclarator(pattern, name)];
  });

  if (moved.length === 0) return;

  const movedNames = new Set(
    moved.flatMap(({ id }) => Object.keys(types.getBindingIdentifiers(id))),
  );

  for (const param of params) {
    if (!types.isAssignmentPattern(param)) continue;

    types.traverseFast(param.right, (node) => {
      if (types.isIdentifier(node) && movedNames.has(node.name)) {
        throw path.buildCodeFrameError("A default cannot read a name of an array pattern.");
      }
    });
  }

  const body = path.get("body");

  if (Array.isArray(body)) throw new Error("A function has one body.");

  const { node } = body;

  // The body can have a `var` with the name of a parameter. A `const` with that name would then be a syntax error.
  const names = types.variableDeclaration("var", moved);

  if (types.isBlockStatement(node)) node.body.unshift(names);
  else if (types.isExpression(node)) {
    body.replaceWith(types.blockStatement([names, types.returnStatement(node)]));
  }
}

const SUPER_SPREAD = "hostSuperSpread";

const isSuperCall = (node: types.Node): node is types.CallExpression =>
  types.isCallExpression(node) && types.isSuper(node.callee);

// Babel cannot convert the spread in `super(...values)`, and the spread of Qt 5.15 works there. So a call holds its place while Babel converts the others. Babel itself writes this form for a subclass that has fields and no constructor.
function hideSuperSpread({ node }: NodePath<types.CallExpression>) {
  if (!isSuperCall(node)) return;

  node.arguments = node.arguments.map((value) =>
    types.isSpreadElement(value) ? createCall(SUPER_SPREAD, value.argument) : value,
  );
}

function showSuperSpread(program: NodePath<types.Program>) {
  types.traverseFast(program.node, (node) => {
    if (!isSuperCall(node)) return;

    node.arguments = node.arguments.map((value) => {
      if (!types.isCallExpression(value)) return value;
      const [source] = value.arguments;

      return types.isIdentifier(value.callee, { name: SUPER_SPREAD }) && types.isExpression(source)
        ? types.spreadElement(source)
        : value;
    });
  });
}

/** Convert each `for...of`, `for...in`, spread, and array pattern to an index loop, which is much faster in Qt 5.15. */
export function createPlayerIterationPlugin() {
  const plugin: PluginObj = {
    visitor: {
      Program: {
        enter(program) {
          program.traverse({
            Function: { exit: convertParameters },
            SpreadElement(path) {
              if (path.parentPath.isObjectExpression()) return;
              path.node.argument = createListCall(path.node.argument);
            },
            CallExpression(path) {
              const [source] = path.node.arguments;

              if (
                types.matchesPattern(path.node.callee, "Array.from") &&
                types.isExpression(source)
              ) {
                path.node.arguments[0] = types.isCallExpression(source)
                  ? createListCall(source)
                  : source;
              }
            },
            NewExpression(path) {
              const { callee, arguments: values } = path.node;
              const [source] = values;

              if (!types.isIdentifier(callee) || !types.isExpression(source)) return;

              const name = COLLECTIONS.get(callee.name);

              if (name === undefined || path.scope.hasBinding(callee.name, true)) return;
              path.replaceWith(
                createCall(name, types.isCallExpression(source) ? createListCall(source) : source),
              );
            },
          });
        },
        exit: showSuperSpread,
      },
      CallExpression: hideSuperSpread,
      ForOfStatement: convertLoop,
      ForInStatement: convertLoop,
    },
  };

  return plugin;
}
