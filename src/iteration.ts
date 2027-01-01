import { types } from "@babel/core";
import type { BabelFile, NodePath, PluginObj } from "@babel/core";

const createCall = (name: string, ...values: types.Expression[]) =>
  types.callExpression(types.identifier(name), values);

const createNames = (...names: (readonly [types.Identifier, types.Expression])[]) =>
  types.variableDeclaration(
    "var",
    names.map(([name, value]) => types.variableDeclarator(name, value)),
  );

/** The statement that gives the next item its name, as the head of the loop does. */
function createItem({ left }: types.ForXStatement, item: types.Expression) {
  if (!types.isVariableDeclaration(left)) {
    return types.expressionStatement(types.assignmentExpression("=", left, item));
  }

  const [declared] = left.declarations;

  if (declared === undefined) throw new Error("The head of a loop declares a name.");

  return types.variableDeclaration(left.kind, [types.variableDeclarator(declared.id, item)]);
}

function createIndexLoop(
  loop: types.ForXStatement,
  items: types.Identifier,
  index: types.Identifier,
  first: readonly types.Statement[] = [],
) {
  const item = types.memberExpression(items, index, true);

  return types.forStatement(
    createNames([index, types.numericLiteral(0)]),
    types.binaryExpression("<", index, types.memberExpression(items, types.identifier("length"))),
    types.assignmentExpression("+=", index, types.numericLiteral(1)),
    types.blockStatement([...first, createItem(loop, item), loop.body]),
  );
}

/** The statement to replace for a loop with its labels, and a function that gives the labels to a new loop. `continue` can name a loop only when the label is directly before it. */
function readLabels(path: NodePath<types.ForXStatement>) {
  const labels: types.Identifier[] = [];
  let outer: NodePath = path;

  while (outer.parentPath?.isLabeledStatement()) {
    outer = outer.parentPath;
    if (outer.isLabeledStatement()) labels.push(outer.node.label);
  }

  const addLabels = (loop: types.Statement) =>
    labels.reduce(
      (body, label) => types.labeledStatement(types.cloneNode(label), body),
      loop,
    );

  return { outer, addLabels };
}

function hasLoop(body: types.Node) {
  let isFound = false;

  types.traverseFast(body, (node) => {
    if (types.isForOfStatement(node)) isFound = true;
  });

  return isFound;
}

// The loop of the engine is right, but slow. So an array gets a copy of the loop with an index. Only the innermost loops get one, or the code would double at each level.
function convertForOf(path: NodePath<types.ForOfStatement>, done: WeakSet<types.Node>) {
  const { node } = path;

  if (done.has(node) || hasLoop(node.body)) return;

  const items = path.scope.generateUidIdentifier("items");
  const index = path.scope.generateUidIdentifier("index");
  const byIndex = createIndexLoop(types.cloneNode(node), items, index);
  const byIterator = types.forOfStatement(node.left, items, node.body);

  const { outer, addLabels } = readLabels(path);

  // Babel visits the new loop too.
  done.add(byIterator);
  outer.replaceWith(
    types.blockStatement([
      createNames([items, createCall("hostOpenItems", node.right)]),
      types.ifStatement(createCall("hostIsList", items), addLabels(byIndex), addLabels(byIterator)),
    ]),
  );
}

function convertForIn(path: NodePath<types.ForInStatement>) {
  const { node } = path;
  const source = path.scope.generateUidIdentifier("source");
  const names = path.scope.generateUidIdentifier("names");
  const index = path.scope.generateUidIdentifier("index");
  const name = types.memberExpression(names, index, true);

  const skip = types.ifStatement(
    types.unaryExpression("!", createCall("hostHasName", source, name)),
    types.continueStatement(),
  );

  const { outer, addLabels } = readLabels(path);

  outer.replaceWith(
    types.blockStatement([
      createNames([source, node.right], [names, createCall("hostListNames", source)]),
      addLabels(createIndexLoop(node, names, index, [skip])),
    ]),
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

/** Convert loops, spreads, and array patterns to forms that are much faster in Qt 5.15 for an array. */
export function createQmlIterationPlugin() {
  const plugin: PluginObj = {
    pre(file: BabelFile & { set: (key: string, value: unknown) => void }) {
      // The functions that Babel adds for an array pattern read each array by its index, also one with its own iterator.
      file.set("helperGenerator", (name: string) =>
        name === "slicedToArray" || name === "toArray" ? types.identifier("hostReadItems") : undefined,
      );
    },
    visitor: {
      Program: {
        enter(program) {
          const done = new WeakSet<types.Node>();

          program.traverse({
            Function: { exit: convertParameters },
            ForOfStatement: { exit: (path) => convertForOf(path, done) },
            ForInStatement: { exit: convertForIn },
            SpreadElement(path) {
              if (!path.parentPath.isObjectExpression()) {
                path.node.argument = createCall("hostReadItems", path.node.argument);
              }
            },
          });
          program.scope.crawl();
        },
        exit: showSuperSpread,
      },
      CallExpression: hideSuperSpread,
    },
  };

  return plugin;
}
