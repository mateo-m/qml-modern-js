import type { NodePath, PluginObj } from "@babel/core";
import { types } from "@babel/core";

/** The expressions whose value becomes the value of `node` without a change. */
function listLast(node: types.Expression): readonly types.Expression[] {
  if (types.isConditionalExpression(node)) return [node.consequent, node.alternate];
  if (types.isLogicalExpression(node)) return [node.right];
  if (types.isSequenceExpression(node)) return node.expressions.slice(-1);
  if (types.isAssignmentExpression(node, { operator: "=" })) return [node.right];

  return [];
}

const endsWithCall = (node: types.Expression): boolean =>
  types.isCallExpression(node) || listLast(node).some(endsWithCall);

const losesValue = (node: types.Expression): boolean =>
  types.isAssignmentExpression(node) ? endsWithCall(node) : listLast(node).some(losesValue);

const isUnused = ({ node, parent }: NodePath<types.Expression>) =>
  types.isExpressionStatement(parent) ||
  (types.isSequenceExpression(parent) && parent.expressions.at(-1) !== node);

/** The value of an assignment to `super`. In Qt 5.15, the engine gives the value of the getter instead. */
function keepSuperValue(path: NodePath<types.AssignmentExpression | types.UpdateExpression>) {
  const { node } = path;
  const target = types.isAssignmentExpression(node) ? node.left : node.argument;

  if (!types.isMemberExpression(target) || !types.isSuper(target.object) || isUnused(path)) return;

  const { scope } = path;
  const steps: types.Expression[] = [];

  const keep = (value: types.Expression) => {
    const name = scope.generateUidIdentifier("value");

    scope.push({ id: name });
    steps.push(types.assignmentExpression("=", name, value));

    return types.cloneNode(name);
  };

  if (target.computed && types.isExpression(target.property)) target.property = keep(target.property);

  const write = (value: types.Expression) =>
    steps.push(types.assignmentExpression("=", types.cloneNode(target), value));

  if (types.isUpdateExpression(node)) {
    const old = keep(types.unaryExpression("+", types.cloneNode(target)));
    const sign = node.operator === "++" ? "+" : "-";
    const changed = types.binaryExpression(sign, old, types.numericLiteral(1));
    const value = node.prefix ? keep(changed) : old;

    write(node.prefix ? value : changed);
    steps.push(types.cloneNode(value));
  } else {
    const sign = node.operator.slice(0, -1) as types.BinaryExpression["operator"];
    const isPlain = node.operator === "=";

    const value = keep(
      isPlain ? node.right : types.binaryExpression(sign, types.cloneNode(target), node.right),
    );

    write(value);
    steps.push(types.cloneNode(value));
  }

  path.replaceWith(types.sequenceExpression(steps));
}

/** Put the value of `return box.item = make()` in a variable first. In a module, V4 leaves the function at the call, and never writes `box.item`. */
export const createQmlReturnsPlugin = (): PluginObj => ({
  visitor: {
    AssignmentExpression: keepSuperValue,
    UpdateExpression: keepSuperValue,
    ArrowFunctionExpression({ node }) {
      if (types.isExpression(node.body) && losesValue(node.body)) {
        node.body = types.blockStatement([types.returnStatement(node.body)]);
      }
    },
    ReturnStatement(path) {
      const { argument } = path.node;

      if (!argument || !losesValue(argument)) return;

      const value = path.scope.generateUidIdentifier("value");

      path.replaceWithMultiple([
        types.variableDeclaration("var", [types.variableDeclarator(value, argument)]),
        types.returnStatement(value),
      ]);
    },
  },
});
