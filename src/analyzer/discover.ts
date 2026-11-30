import ts from 'typescript';
import { decoratorsOf, isInNodeModules, type DecoratorInfo } from './ast.js';
import type { Context } from './context.js';
import type { ClassInfo } from './resolve.js';

export const PROVIDER_DECORATORS = new Set(['Injectable', 'Controller', 'Resolver', 'WebSocketGateway']);
const CLASS_DECORATORS = new Set(['Module', 'Global', ...PROVIDER_DECORATORS]);
const NEST_PACKAGE = /[\\/]node_modules[\\/]@nestjs[\\/]/;

/** Every class in the source files that carries a Nest class decorator. */
export function findDecoratedClasses(ctx: Context, sourceFiles: readonly ts.SourceFile[]): ClassInfo[] {
  const found: ClassInfo[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node) && node.name && decoratorsOf(node).some((d) => isNestDecorator(ctx, d))) {
      const info = ctx.resolver.classInfo(node);
      found.push(info);
      if (info.decorators.has('Module')) ctx.moduleClasses.add(info.id);
    }
    ts.forEachChild(node, visit);
  };
  for (const sf of sourceFiles) visit(sf);
  return found;
}

/** `@Module`, `@Injectable`, ... imported from `@nestjs/*`, or from the project itself (custom wrappers). */
function isNestDecorator(ctx: Context, decorator: DecoratorInfo): boolean {
  if (!CLASS_DECORATORS.has(decorator.name)) return false;
  const expr = decorator.node.expression;
  const target = ts.isCallExpression(expr) ? expr.expression : expr;
  const file = ctx.resolver.declarationOf(target)?.getSourceFile().fileName;
  // Types not installed, or declared in the project: trust the name.
  if (!file || !isInNodeModules(file)) return true;
  return NEST_PACKAGE.test(file);
}
