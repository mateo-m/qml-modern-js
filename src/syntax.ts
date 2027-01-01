import { types } from "@babel/core";
import type { NodePath, PluginObj } from "@babel/core";

const SPREAD_NAME = "hostSpread";

const DEFINE_NAME = "hostDefineProperties";

const CALL_NAME = "hostCallMethod";

const ARRAY_METHODS: ReadonlySet<string> = new Set([
  ...["at", "flat", "flatMap", "findLast", "findLastIndex"],
  ...["toSorted", "toSpliced", "toReversed"],
]);

type ClassNode = types.ClassDeclaration | types.ClassExpression;

const isAccessor = (member: types.Node): member is types.ObjectMethod =>
  types.isObjectMethod(member) && (member.kind === "get" || member.kind === "set");

const createSpread = (sources: readonly types.Expression[]) =>
  types.callExpression(types.identifier(SPREAD_NAME), [...sources]);

// `Object.assign` calls a getter and keeps only its value. So a getter goes on the object after the copy.
const createAccessorSpread = (target: types.Expression, member: types.ObjectMethod) =>
  types.callExpression(types.identifier(DEFINE_NAME), [
    target,
    types.callExpression(
      types.memberExpression(
        types.identifier("Object"),
        types.identifier("getOwnPropertyDescriptors"),
      ),
      [types.objectExpression([member])],
    ),
  ]);

function convertSpread(path: NodePath<types.ObjectExpression>) {
  const { properties } = path.node;

  if (!properties.some((member) => types.isSpreadElement(member))) return;

  let literal = types.objectExpression([]);
  let sources: types.Expression[] = [literal];

  for (const member of properties) {
    if (types.isSpreadElement(member)) {
      sources.push(member.argument);
    } else if (isAccessor(member)) {
      sources = [createAccessorSpread(createSpread(sources), member)];
    } else {
      if (sources.at(-1) !== literal) {
        literal = types.objectExpression([]);
        sources.push(literal);
      }

      literal.properties.push(member);
    }
  }

  path.replaceWith(createSpread(sources));
}

function convertArrayCall({ node }: NodePath<types.CallExpression>) {
  const { callee } = node;

  // The `apply` of a function gives undefined for each item of a typed array, so text from bytes gets only `\0` letters. Reflect.apply reads the items.
  if (types.isMemberExpression(callee) && types.matchesPattern(callee, "String.fromCharCode.apply")) {
    node.callee = types.memberExpression(types.identifier("Reflect"), types.identifier("apply"));
    node.arguments.unshift(callee.object);

    return;
  }

  if (
    !types.isMemberExpression(callee) ||
    callee.computed ||
    !types.isIdentifier(callee.property) ||
    !ARRAY_METHODS.has(callee.property.name) ||
    types.isSuper(callee.object)
  ) {
    return;
  }

  node.callee = types.identifier(CALL_NAME);
  node.arguments.unshift(callee.object, types.stringLiteral(callee.property.name));
}

function convertPrivateNames(path: NodePath<ClassNode>, prefix: string) {
  path.traverse({
    ClassPrivateProperty(member) {
      const { key, value, static: isStatic } = member.node;
      const name = types.identifier(prefix + key.id.name);

      member.replaceWith(types.classProperty(name, value, null, null, false, isStatic));
    },
    ClassPrivateMethod(member) {
      const { key, kind, params, body, static: isStatic, async, generator } = member.node;
      const name = types.identifier(prefix + key.id.name);
      const method = types.classMethod(kind, name, params, body, false, isStatic);

      method.async = async ?? false;
      method.generator = generator ?? false;
      member.replaceWith(method);
    },
    PrivateName(name) {
      const { parent } = name;
      const text = prefix + name.node.id.name;

      if (types.isBinaryExpression(parent)) {
        name.replaceWith(types.stringLiteral(text));
      } else if (types.isMemberExpression(parent) || types.isOptionalMemberExpression(parent)) {
        name.replaceWith(types.identifier(text));
      }
    },
  });
}

// In Qt 5.15, the `source` of a RegExp gives `\\/` for `\/`. A library that makes a new RegExp from that text, such as `moo`, then matches other text.
function convertSlashes({ node }: NodePath<types.RegExpLiteral>) {
  node.pattern = node.pattern.replaceAll(/\\[^]/g, (escape) =>
    escape === String.raw`\/` ? String.raw`\x2F` : escape,
  );
}

// For a RegExp with named groups, Babel adds a subclass and assigns its `exec`. In Qt 5.15 the methods of RegExp.prototype are read-only, so an assignment of the same name on the subclass fails too, and the match gets no groups.
function convertGroupMethods(path: NodePath<types.AssignmentExpression>) {
  const { left, right } = path.node;

  if (
    !types.isMemberExpression(left) ||
    !types.isExpression(left.property) ||
    !types.matchesPattern(left.object, "BabelRegExp.prototype")
  ) {
    return;
  }

  const name =
    types.isIdentifier(left.property) && !left.computed
      ? types.stringLiteral(left.property.name)
      : left.property;

  path.replaceWith(
    types.callExpression(
      types.memberExpression(types.identifier("Object"), types.identifier("defineProperty")),
      [left.object, name, types.objectExpression([types.objectProperty(types.identifier("value"), right)])],
    ),
  );
}

/** Convert object spreads, new array methods, private names, and escaped slashes to forms that Qt 5.15 reads correctly and fast. */
export function createQmlSyntaxPlugin() {
  let classes = 0;

  const plugin: PluginObj = {
    visitor: {
      ObjectExpression: { exit: convertSpread },
      CallExpression: convertArrayCall,
      Program: {
        enter(program) {
          program.traverse({
            Class: {
              // An inner class must change first. A private name that is still there belongs to the outer class.
              exit(path: NodePath<ClassNode>) {
                classes += 1;
                convertPrivateNames(path, `$${classes}_`);
              },
            },
          });
        },
        // The plugins that convert a RegExp write `\/` again and add the subclass, so this must be the last step.
        exit(program) {
          program.traverse({
            RegExpLiteral: convertSlashes,
            AssignmentExpression: convertGroupMethods,
          });
        },
      },
    },
  };

  return plugin;
}
