# nest-cartograph

[![CI](https://github.com/DoIttikorn/nest-cartograph/actions/workflows/ci.yml/badge.svg)](https://github.com/DoIttikorn/nest-cartograph/actions/workflows/ci.yml)
[![Website](https://github.com/DoIttikorn/nest-cartograph/actions/workflows/website.yml/badge.svg)](https://github.com/DoIttikorn/nest-cartograph/actions/workflows/website.yml)
[![npm version](https://img.shields.io/npm/v/nest-cartograph)](https://www.npmjs.com/package/nest-cartograph)
[![npm downloads](https://img.shields.io/npm/dm/nest-cartograph)](https://www.npmjs.com/package/nest-cartograph)
[![Node](https://img.shields.io/node/v/nest-cartograph)](package.json)
[![License: MIT](https://img.shields.io/npm/l/nest-cartograph)](LICENSE)
[![Live demo](https://img.shields.io/badge/demo-live-2ea44f)](https://doittikorn.github.io/nest-cartograph/)

nest-cartograph reads the TypeScript source of a NestJS app and maps its modules, providers, controllers, and injections. You then explore the map in your browser.

```bash
npx nest-cartograph
```

The analyzer does not run your app, so it needs no database, no environment variables, and no build. It reads the code with the TypeScript compiler API, the same way your editor does.

## How it works

nest-cartograph works in two steps, like `go test -coverprofile` followed by `go tool cover -html`:

| Step       | Command                                    | Output                                        |
| ---------- | ------------------------------------------ | --------------------------------------------- |
| 1. Analyze | `npx nest-cartograph analyze`              | `cartograph.json`                             |
| 2. View    | `npx nest-cartograph view cartograph.json` | an interactive map at `http://127.0.0.1:4300` |

With no command, `npx nest-cartograph` runs both steps and does not write `cartograph.json`.

`cartograph.json` has no timestamps, and its nodes and edges are sorted by id. The same code always gives the same file, so you can commit it and review architecture changes in a pull request.

## Commands

```bash
npx nest-cartograph analyze                       # writes ./cartograph.json
npx nest-cartograph analyze -p apps/api/tsconfig.json -o docs/cartograph.json
npx nest-cartograph analyze -o - | jq '.cycles'   # JSON to stdout
npx nest-cartograph analyze --fail-on-cycles      # exit code 2 when modules import each other without forwardRef()

npx nest-cartograph view                          # serves ./cartograph.json and opens the browser
npx nest-cartograph view docs/cartograph.json --port 5055 --no-open
npx nest-cartograph view -o cartograph.html       # one self-contained HTML file, no server needed
```

The summary, warnings, and cycles go to stderr, so `-o -` writes only JSON to stdout. `view` prints the URL that it serves on. If the port is taken, `view` picks a free one. Run `npx nest-cartograph --help` for every option.

## Use the map

### Follow one flow through a large app

On a large app, the **Providers** view has too many nodes to read. Type a name in the search box and press **Enter**. The map then shows only the flow around the classes that match. Controllers sit on the left, and repositories and Kafka producers sit on the right.

The panel on the left has three filters:

- **Relationship** sets the direction and the distance. **Calls →** follows what the matches depend on. **← Called by** follows what depends on the matches. **Both** follows both directions. **1 hop**, **2 hops**, **3 hops**, and **All hops** set how far the flow goes.
- **Layers** shows or hides each layer: **Controllers**, **Services**, **Database**, **Kafka / events**, **External APIs**, **Guards / pipes**, **Logger / config**, and **Interfaces**. nest-cartograph guesses the layer of a class from its name. **Guards / pipes**, **Logger / config**, and **Interfaces** start hidden. The flow skips over a hidden interface, so `Controller → IFooService → FooService` shows as `Controller → FooService`. Any other hidden layer ends the flow at that point.
- **Modules** lists every module that the flow reaches, such as `ReportModule` when you search for `employee`. Clear the checkbox of a module to drop that module from the flow.

Press **Esc** to close the open panels. Press **Esc** again to leave the flow view.

To start a flow from one node, click the node, then click **Show flow** in its details.

### Open a class in your editor

When nest-cartograph serves the map, the details of a node show **Open in** with a **VS Code** link and a **Zed** link. Each link opens the class at its line through a `vscode://` or `zed://` URL. Both `npx nest-cartograph` and `nest-cartograph view` serve the map.

An HTML file written with `-o` has no editor links. That file is meant to be shared, so it contains no paths from your machine.

## What the analyzer understands

Each row shows a NestJS pattern and what it becomes on the map.

| In your code                                                                                                 | On the map                                          |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `@Module({ imports, providers, controllers, exports })`                                                      | modules, what they own, and what they export        |
| `ConfigModule.forRoot(...)`, `TypeOrmModule.forFeature(...)`                                                 | an import labelled with the method                  |
| `static forRoot() { return { module: ThisModule, providers, exports, global } }`                             | the providers and exports of the returned module    |
| `@Global()`                                                                                                  | global modules                                      |
| `forwardRef(() => X)` in imports and `@Inject()`                                                             | dashed edges and cycle detection                    |
| `[...SHARED_PROVIDERS]`, `providers: ORDERS_PROVIDERS`, `.concat()`                                          | arrays held in constants, across files              |
| `useClass`, `useValue`, `useFactory` with `inject`, `useExisting`                                            | custom providers                                    |
| constructor parameters, `@Inject(TOKEN)`, `@Optional()`, `@Inject()` properties                              | injection edges                                     |
| string tokens, `Symbol('x')`, constants that hold either                                                     | one node per token, shared by provider and consumer |
| any decorator whose name starts with `Inject`, such as `@InjectRepository(User)` or `@InjectModel(Cat.name)` | a token named after the decorator call              |

The analyzer also warns about decorated classes that no module registers, injections that have no token, and anything that it cannot resolve.

**Limits.** The analyzer does not run your code, so the map gets these cases wrong or leaves them out:

- For a module picked at runtime, such as `cond ? A : B`, the map shows both `A` and `B`.
- Providers built in a loop are missing.
- Providers created inside a third-party dynamic module are missing.

## The JSON format

`analyze` writes a file with this shape:

```jsonc
  {
    "schemaVersion": 1,
    "project": { "root": ".", "tsconfig": "tsconfig.json" },
    "nodes": [
      { "id": "src/users/users.module.ts#UsersModule", "kind": "module", "name": "UsersModule", "file": "src/users/users.module.ts", "line": 6 },
      { "id": "src/users/users.service.ts#UsersService", "kind": "provider", "providerType": "class", "name": "UsersService", "file": "src/users/users.service.ts", "line": 8 }
    ],
    "edges": [
      { "from": "src/app.module.ts#AppModule", "to": "src/users/users.module.ts#UsersModule", "kind": "imports" },
      { "from": "src/users/users.module.ts#UsersModule", "to": "src/users/users.service.ts#UsersService", "kind": "provides" }
    ],
    "cycles": [{ "ids": ["..."], "names": ["UsersModule", "OrdersModule"], "guarded": true }],
    "warnings": []
  }
```

Each edge has one of six kinds: `imports`, `provides`, `controls`, `exports`, `injects`, and `aliases`. The full types are in [`src/schema.ts`](src/schema.ts). The package also exports these types and the `analyze()` function:

```ts
import { analyze, type Cartograph } from 'nest-cartograph';

const map: Cartograph = analyze({ project: 'tsconfig.json' });
```

## Requirements

nest-cartograph needs Node.js 22 or later. It ships with its own TypeScript 6, so your project can use any TypeScript version. That includes TypeScript 7, which has no compiler API yet.

## Development

```bash
npm install
npm run check          # everything that CI and the release run: lint, typecheck, test, build, package checks, and the CLI on the fixture app
npm test               # analyzer golden test and UI logic tests (vitest)
npm run test:update    # rewrites test/testdata/app.golden.json after an intended change
npm run test:perf      # timing and memory tests on a generated 2,800-file app and a 32,000-node map; prints the numbers
npm run lint           # oxlint
npm run typecheck      # src/ and test/, then ui/
npm run build          # tsc to dist/, then vite to dist/ui/index.html
npm run dev:ui         # the UI with hot reload, on the map of the fixture app
npm run build:website  # website/ to website/dist, with the map of the fixture app as the live demo
node dist/cli/index.js -p test/fixtures/tsconfig.json   # runs the built CLI
```

The tree below says what each part of the source does. Run `git ls-files src ui test` for every file.

```txt
src/
  index.ts      the package API: analyze(), findModuleCycles(), and the schema types
  cli/          index.ts (commands) · analyze.ts (step 1) · view.ts (step 2: server, browser) · html.ts (embeds the JSON in the UI)
  analyzer/     index.ts (the passes) · program.ts (tsconfig to ts.Program) · resolve.ts (names to classes, tokens, and arrays)
                discover.ts (finds decorated classes) · modules.ts (@Module, forRoot) · providers.ts (custom providers) · injection.ts (constructors, @Inject)
                context.ts (shared state) · ast.ts (syntax helpers)
  graph/        builder.ts (dedupe, placeholders, stable order) · cycles.ts (module cycles, with Tarjan's algorithm)
  schema.ts     the cartograph.json contract, shared with the UI
ui/             React, React Flow (@xyflow/react), and elkjs, built by Vite into one HTML file
  src/          App.tsx · load.ts · toFlow.ts (JSON to nodes and edges) · layout.ts (ELK positions and edge routes)
                elk.ts (runs ELK in a web worker) · focus.ts (the flow view: layers and filters)
                editor.ts (editor links) · measure.ts (text widths)
                nodes/ · edges/RoutedEdge.tsx · panels/
test/
  fixtures/app    a NestJS app that covers every case in the analyzer table
  fixtures/cycle  two modules that import each other without forwardRef()
  perf/           timing tests and the generator for their large inputs
  testdata/       golden output
```

### Release a version

A pushed `v*` tag starts the release workflow. The workflow runs `npm run check` and publishes with npm Trusted Publishing. It fails if the tag does not match the version in `package.json`.

1. Run `npm version patch`, or `npm version minor` for a minor release. npm commits the bump with the message `x.y.z` and tags the commit `vx.y.z`.
2. Push the commit, then the tag:

   ```bash
   git push origin main && git push origin vx.y.z
   ```

3. Watch the release workflow with `gh run watch`.
4. Confirm the published version with `npm view nest-cartograph version`.

The workflow cannot publish the first version of a new package. Publish that version by hand with `npm publish`, because the Trusted Publisher setting is on the package page on npmjs.com.

## License

MIT. The bundled UI includes [elkjs](https://github.com/kieler/elkjs) (EPL-2.0) and [React Flow](https://reactflow.dev) (MIT).
