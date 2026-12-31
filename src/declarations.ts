import type { NodePath, PluginObj } from "@babel/core";
import { types } from "@babel/core";

/** Declare a variable before the code that uses it. Qt 6 gives a warning for each use above the declaration, also when that code runs later. Code that reads the variable too early gets undefined and no ReferenceError, as in a bundle of esbuild. */
function declareFirst(path: NodePath<types.Program | types.Function>) {
  const names: string[] = [];

  for (const [name, binding] of Object.entries(path.scope.bindings)) {
    const { start } = binding.identifier;

    const isUsedAbove = [...binding.referencePaths, ...binding.constantViolations].some(
      ({ node }) => (node.start ?? 0) < (start ?? 0),
    );

    const statement = binding.path.parentPath?.node;

    if (!isUsedAbove || !types.isVariableDeclaration(statement)) continue;
    statement.kind = "var";
    names.push(name);
  }

  if (names.length === 0) return;

  const { node } = path;
  const block = types.isProgram(node) ? node : node.body;

  // Only a block can declare a variable.
  if (!types.isProgram(block) && !types.isBlockStatement(block)) return;

  block.body.unshift(
    types.variableDeclaration(
      "var",
      names.map((name) => types.variableDeclarator(types.identifier(name))),
    ),
  );
}

export const createQmlDeclarationsPlugin = (): PluginObj => ({
  visitor: {
    Program: declareFirst,
    Function: declareFirst,
  },
});
