import { transformAsync, types } from "@babel/core";
import type { NodePath, PluginObj } from "@babel/core";

const LAZY_NAME = "createLazySchema";

const PARSE_METHODS = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync"]);

const findRootName: (node: types.Node) => string | undefined = (node) => {
  if (types.isIdentifier(node)) return node.name;

  if (types.isCallExpression(node)) return findRootName(node.callee);

  if (types.isMemberExpression(node)) return findRootName(node.object);

  return undefined;
};

const unwrapTypes: (node: types.Expression) => types.Expression = (node) =>
  types.isTSSatisfiesExpression(node) || types.isTSAsExpression(node)
    ? unwrapTypes(node.expression)
    : node;

function isSchemaCall(node: types.Expression, zodNames: ReadonlySet<string>) {
  if (!types.isCallExpression(node)) return false;

  const { callee } = node;

  const isParse =
    types.isMemberExpression(callee) &&
    types.isIdentifier(callee.property) &&
    PARSE_METHODS.has(callee.property.name);

  const root = findRootName(node);

  return !isParse && root !== undefined && (zodNames.has(root) || root.endsWith("Schema"));
}

function createLazyValue(node: types.Expression, zodNames: ReadonlySet<string>) {
  const value = unwrapTypes(node);

  if (isSchemaCall(value, zodNames)) {
    const lazy = types.callExpression(types.identifier(LAZY_NAME), [
      types.arrowFunctionExpression([], value),
    ]);

    return types.addComment(lazy, "leading", " @__PURE__ ");
  }

  if (types.isObjectExpression(value)) {
    for (const member of value.properties) {
      if (types.isObjectProperty(member) && types.isExpression(member.value)) {
        member.value = createLazyValue(member.value, zodNames);
      }
    }
  }

  return node;
}

function createPlugin(lazyModule: string) {
  const plugin: PluginObj = {
    visitor: {
      Program(program: NodePath<types.Program>) {
        const zodNames = new Set<string>();

        for (const statement of program.node.body) {
          if (types.isImportDeclaration(statement) && statement.source.value === "zod") {
            for (const { local } of statement.specifiers) zodNames.add(local.name);

            // `import { z }` keeps all of Zod in the bundle, with its error texts in 50 languages. A namespace import keeps only the parts in use.
            statement.specifiers = statement.specifiers.map((specifier) =>
              specifier.local.name === "z"
                ? types.importNamespaceSpecifier(specifier.local)
                : specifier,
            );
          }

          const declaration = types.isExportNamedDeclaration(statement)
            ? statement.declaration
            : statement;

          if (!types.isVariableDeclaration(declaration)) continue;

          for (const declarator of declaration.declarations) {
            if (declarator.init) declarator.init = createLazyValue(declarator.init, zodNames);
          }
        }

        program.traverse({
          VariableDeclarator: ({ node }) => {
            const { init } = node;

            if (!types.isCallExpression(init)) return;
            const root = findRootName(init);

            // Inside a function, a name that ends with `Schema` can hold a parsed value, so only a direct Zod call counts here.
            if (root !== undefined && zodNames.has(root)) {
              node.init = createLazyValue(init, zodNames);
            }
          },
        });

        program.node.body.unshift(
          types.importDeclaration(
            [types.importSpecifier(types.identifier(LAZY_NAME), types.identifier(LAZY_NAME))],
            types.stringLiteral(lazyModule),
          ),
        );
      },
    },
  };

  return plugin;
}

/** Create each Zod schema of a module at its first use, and not when the app starts. */
export async function convertSchemasToLazy(code: string, path: string, lazyModule: string) {
  const converted = await transformAsync(code, {
    babelrc: false,
    configFile: false,
    filename: path,
    sourceType: "module",
    parserOpts: { plugins: ["typescript"] },
    plugins: [createPlugin(lazyModule)],
  });

  return converted?.code ?? code;
}
