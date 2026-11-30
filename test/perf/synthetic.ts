import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Cartograph, CartographEdge, CartographNode } from '../../src/schema.js';

/**
 * A map shaped like a big layered app: `modules` feature modules in an import chain, each with a
 * controller, `services` services in a call chain, an interface token bound with `useClass`, and a
 * repository. Every class injects one shared `LoggerService`, the hub that punishes quadratic code.
 */
export function syntheticMap(modules: number, services = 4): Cartograph {
  const nodes: CartographNode[] = [];
  const edges: CartographEdge[] = [];
  const logger = 'src/logger.ts#LoggerService';
  nodes.push({ id: 'src/core.module.ts#CoreModule', kind: 'module', name: 'CoreModule', global: true });
  nodes.push({ id: logger, kind: 'provider', name: 'LoggerService', providerType: 'class' });
  edges.push({ from: 'src/core.module.ts#CoreModule', to: logger, kind: 'provides' });

  for (let m = 0; m < modules; m++) {
    const file = (name: string) => `src/f${m}/${name}.ts#${name}`;
    const module = file(`F${m}Module`);
    nodes.push({ id: module, kind: 'module', name: `F${m}Module` });
    if (m > 0) edges.push({ from: `src/f${m - 1}/F${m - 1}Module.ts#F${m - 1}Module`, to: module, kind: 'imports' });

    const add = (id: string, node: Omit<CartographNode, 'id'>, deps: string[]) => {
      nodes.push({ id, ...node });
      edges.push({ from: module, to: id, kind: node.kind === 'controller' ? 'controls' : 'provides' });
      deps.forEach((to, at) => edges.push({ from: id, to, kind: 'injects', at }));
    };
    const token = `token:IF${m}Repository`;
    const repository = file(`F${m}Repository`);
    const service = (s: number) => file(`F${m}S${s}Service`);
    add(file(`F${m}Controller`), { kind: 'controller', name: `F${m}Controller` }, [service(0), logger]);
    for (let s = 0; s < services; s++) {
      const next = s + 1 < services ? service(s + 1) : token;
      add(service(s), { kind: 'provider', name: `F${m}S${s}Service`, providerType: 'class' }, [next, logger]);
    }
    add(token, { kind: 'provider', name: `IF${m}Repository`, providerType: 'class', implementation: `F${m}Repository` }, [logger]);
    add(repository, { kind: 'provider', name: `F${m}Repository`, providerType: 'class' }, [logger]);
    edges.push({ from: token, to: repository, kind: 'aliases' });
  }
  return { schemaVersion: 1, project: { root: '.' }, nodes, edges, cycles: [], warnings: [] };
}

/**
 * Write a NestJS project of the same shape to `dir` and return its tsconfig path. `@nestjs/common`
 * is resolved from this repository's node_modules through `paths`, so `dir` can be anywhere.
 */
export function syntheticProject(dir: string, modules: number, services = 4): string {
  const nest = path.resolve('node_modules/@nestjs/common');
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  write(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        experimentalDecorators: true,
        skipLibCheck: true,
        types: [],
        paths: { '@nestjs/common': [nest] },
      },
      include: ['src'],
    }),
  );
  write('src/logger.ts', `import { Injectable } from '@nestjs/common';\n@Injectable()\nexport class LoggerService {}\n`);

  const imports: string[] = [];
  for (let m = 0; m < modules; m++) {
    const names = Array.from({ length: services }, (_, s) => `F${m}S${s}Service`);
    names.forEach((name, s) => {
      const next = names[s + 1];
      const dep = next ? `private readonly next: ${next}` : `@Inject('IF${m}Repository') private readonly repo: F${m}Repository`;
      const depImport = next ? `import { ${next} } from './${next}';` : `import { F${m}Repository } from './F${m}Repository';`;
      write(
        `src/f${m}/${name}.ts`,
        `import { Inject, Injectable } from '@nestjs/common';\nimport { LoggerService } from '../logger';\n${depImport}\n` +
          `@Injectable()\nexport class ${name} {\n  constructor(${dep}, private readonly logger: LoggerService) {}\n  run(): unknown { return [Inject, this.logger]; }\n}\n`,
      );
    });
    write(
      `src/f${m}/F${m}Repository.ts`,
      `import { Injectable } from '@nestjs/common';\nimport { LoggerService } from '../logger';\n@Injectable()\nexport class F${m}Repository {\n  constructor(private readonly logger: LoggerService) {}\n}\n`,
    );
    write(
      `src/f${m}/F${m}Controller.ts`,
      `import { Controller } from '@nestjs/common';\nimport { LoggerService } from '../logger';\nimport { ${names[0]} } from './${names[0]}';\n` +
        `@Controller()\nexport class F${m}Controller {\n  constructor(private readonly service: ${names[0]}, private readonly logger: LoggerService) {}\n}\n`,
    );
    const previous = m > 0 ? `import { F${m - 1}Module } from '../f${m - 1}/F${m - 1}Module';\n` : '';
    write(
      `src/f${m}/F${m}Module.ts`,
      `import { Module } from '@nestjs/common';\nimport { LoggerService } from '../logger';\n${previous}` +
        `import { F${m}Controller } from './F${m}Controller';\nimport { F${m}Repository } from './F${m}Repository';\n` +
        names.map((n) => `import { ${n} } from './${n}';\n`).join('') +
        `@Module({\n  imports: [${m > 0 ? `F${m - 1}Module` : ''}],\n  controllers: [F${m}Controller],\n` +
        `  providers: [LoggerService, ${names.join(', ')}, F${m}Repository, { provide: 'IF${m}Repository', useClass: F${m}Repository }],\n})\nexport class F${m}Module {}\n`,
    );
    imports.push(`F${m}Module`);
  }
  const last = imports.at(-1)!;
  write(
    'src/app.module.ts',
    `import { Module } from '@nestjs/common';\nimport { ${last} } from './f${modules - 1}/${last}';\n@Module({ imports: [${last}] })\nexport class AppModule {}\n`,
  );
  return path.join(dir, 'tsconfig.json');
}
