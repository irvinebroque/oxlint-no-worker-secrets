import { propertyName, stringValue } from './ast.mjs';

const forbiddenUpload =
  /--secrets-file\b|\bwrangler\s+(?:versions\s+)?secret\s+(?:put|bulk)\b|\bcf\s+workers\s+secrets\s+(?:put|update)\b/u;
const forbiddenArgv = /\b(?:versions )?secret (?:put|bulk)\b|\bworkers secrets (?:put|update)\b/u;

function importedName(binding, module) {
  if (
    binding?.node.type === 'ImportSpecifier' &&
    binding.parent.source.value === module &&
    binding.parent.importKind !== 'type' &&
    binding.node.importKind !== 'type'
  ) {
    return binding.node.imported.name;
  }
}

// Resolve imports at the use site, including aliases and destructuring. A local
// object or a shadowing parameter named "bindings" is not the cf/config API.
function configBinding(source, node, depth = 0) {
  if (!node || depth > 12) {
    return;
  }
  const resolve = (value) => configBinding(source, value, depth + 1);
  if (node.type === 'MemberExpression') {
    const object = resolve(node.object);
    return object && object + '.' + propertyName(node);
  }
  if (node.type === 'Identifier') {
    let binding;
    for (let scope = source.getScope(node); scope; scope = scope.upper) {
      const variable = scope.set.get(node.name);
      if (variable) {
        binding = variable.defs.length === 1 ? variable.defs[0] : undefined;
        break;
      }
    }
    if (importedName(binding, 'cf/config') === 'bindings') {
      return 'cf.bindings';
    }
    if (
      binding?.node.type === 'ImportNamespaceSpecifier' &&
      binding.parent.source.value === 'cf/config' &&
      binding.parent.importKind !== 'type'
    ) {
      return 'cf';
    }
    if (binding?.node.type === 'VariableDeclarator' && binding.parent.kind === 'const') {
      const value = resolve(binding.node.init);
      if (value && binding.node.id.type === 'ObjectPattern') {
        const property = binding.node.id.properties.find((item) => item.value?.name === node.name);
        return property && value + '.' + propertyName(property);
      }
      return value;
    }
  }
  if (
    node.type === 'CallExpression' &&
    node.callee.name === 'require' &&
    stringValue(node.arguments[0]) === 'cf/config'
  ) {
    return 'cf';
  }
}

export const rule = {
  create(context) {
    function check(node, text) {
      if (text && forbiddenUpload.test(text)) {
        context.report({ node, message: 'Do not upload Worker secrets. Use Secrets Store.' });
      }
    }
    return {
      CallExpression(node) {
        if (configBinding(context.sourceCode, node.callee) === 'cf.bindings.secret') {
          context.report({
            node,
            message: 'Replace bindings.secret() with a Secrets Store binding.',
          });
        }
      },
      Literal(node) {
        check(node, stringValue(node));
      },
      TemplateLiteral(node) {
        check(node, node.quasis.map((part) => part.value.cooked).join('*'));
      },
      ArrayExpression(node) {
        // CLI wrappers commonly take only the argv array, with the executable supplied by the wrapper.
        const args = node.elements.map((part) => stringValue(part) ?? '*').join(' ');
        if (forbiddenArgv.test(args)) {
          context.report({ node, message: 'Do not upload Worker secrets. Use Secrets Store.' });
        }
      },
    };
  },
};

export default {
  meta: { name: 'oxlint-no-worker-secrets' },
  rules: {
    'no-worker-secrets': rule,
  },
};
