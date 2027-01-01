import type { PluginObj } from "@babel/core";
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

/** Put the value of `return box.item = make()` in a variable first. In a module, V4 leaves the function at the call, and never writes `box.item`. */
export const createQmlReturnsPlugin = (): PluginObj => ({
  visitor: {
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
