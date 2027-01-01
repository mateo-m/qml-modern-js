import { types } from "@babel/core";
import type { NodePath, PluginObj } from "@babel/core";

type Binding = NonNullable<ReturnType<NodePath["scope"]["getBinding"]>>;

/** The branch of an `if` that makes the function with this code. The `if` is inside the loop, and not inside another function. */
function findBranch(reference: NodePath, binding: Binding) {
  let branch: NodePath | null = null;
  let path: NodePath | null = reference;

  while (path !== null && path.node !== binding.scope.block) {
    if (path.isFunction()) branch = null;
    else if (path.parentPath?.isIfStatement() && path.key !== "test") branch ??= path;
    path = path.parentPath;
  }

  return branch;
}

const isCaptured = (reference: NodePath, binding: Binding) =>
  reference.scope.getFunctionParent() !== binding.scope.getFunctionParent();

/** The position of the statement with this code in the block that has the names of `binding`. */
const findPosition = (path: NodePath, binding: Binding) =>
  Number(path.find((parent) => parent.parent === binding.scope.block)?.key);

function narrowBinding(name: string, binding: Binding) {
  if (!binding.constant || !["const", "let"].includes(binding.kind)) return;

  const captures = binding.referencePaths.filter((reference) => isCaptured(reference, binding));
  const branches = new Set(captures.map((reference) => findBranch(reference, binding)));
  const declared = findPosition(binding.path, binding);

  for (const branch of branches) {
    if (branch === null || findPosition(branch, binding) <= declared) return;
  }

  for (const branch of branches) {
    if (branch === null) return;

    const copy = binding.scope.generateUidIdentifier(name);

    for (const reference of captures) {
      if (reference.isIdentifier() && reference.isDescendant(branch)) reference.node.name = copy.name;
    }

    const declaration = types.variableDeclaration("const", [
      types.variableDeclarator(copy, types.identifier(name)),
    ]);

    if (branch.isBlockStatement()) branch.node.body.unshift(declaration);
    else if (branch.isStatement())
      branch.replaceWith(types.blockStatement([declaration, branch.node]));
  }
}

// When a function in a loop reads a name of the loop, QML makes a new scope object in each round, also when the round never makes the function. So the branch that makes the function gets its own copy of the name. A loop that reads ten properties is then twice as fast.
/** Move the names that a function reads from a loop into the `if` that makes the function. */
export function createQmlClosurePlugin() {
  const plugin: PluginObj = {
    visitor: {
      Program: {
        exit(program) {
          program.scope.crawl();

          const evals: NodePath[] = [];

          program.traverse({
            CallExpression(path) {
              if (path.get("callee").isIdentifier({ name: "eval" })) evals.push(path);
            },
          });
          program.traverse({
            Scopable(path) {
              const isInLoop = path.findParent((parent) => parent.isLoop() || parent.isFunction());

              if (!path.isBlockStatement() || !isInLoop?.isLoop()) return;

              // The text of an `eval` can change each name that it sees.
              if (evals.some((call) => call.isDescendant(path))) return;

              for (const [name, binding] of Object.entries(path.scope.bindings)) {
                if (binding.scope.block === path.node) narrowBinding(name, binding);
              }
            },
          });
        },
      },
    },
  };

  return plugin;
}
