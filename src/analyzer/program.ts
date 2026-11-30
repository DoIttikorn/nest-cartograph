import path from 'node:path';
import ts from 'typescript';
import { isInNodeModules } from './ast.js';

export interface ProgramOptions {
  /** tsconfig.json to read. Default: `tsconfig.json` in the current directory. Ignored when `files` is set. */
  project?: string;
  /** Analyse these entry files instead of reading a tsconfig. Their imports are followed. */
  files?: string[];
  /** File paths in the output are relative to this directory. Default: the tsconfig's directory, or the current directory. */
  rootDir?: string;
  /** Skip source files whose path contains the string or matches the RegExp. Default: spec and test files. */
  exclude?: (string | RegExp)[];
}

export interface LoadedProgram {
  program: ts.Program;
  rootDir: string;
  /** Absolute path of the tsconfig that was read. */
  tsconfig?: string;
  /** The files to look for decorated classes in: no declaration files, nothing from node_modules, no excluded files. */
  sourceFiles: ts.SourceFile[];
}

const DEFAULT_EXCLUDE = [/\.(spec|test|e2e-spec)\.[cm]?tsx?$/];

/**
 * Options that hold whatever the tsconfig says: decorators parse the way Nest compiles them, and
 * nothing is loaded that the analyzer never looks at.
 *
 * The analyzer follows names to declarations in the project and its dependencies. It never asks for
 * a global type, so the standard library (`noLib`) and the `@types/*` packages that TypeScript adds
 * on its own (`types`) are left out. On a small app those are most of the memory.
 */
const REQUIRED: ts.CompilerOptions = { experimentalDecorators: true, noEmit: true, skipLibCheck: true, noLib: true, types: [] };

/** A compiler host that skips JSDoc comments: declaration files are full of them, and none is read. */
function hostFor(options: ts.CompilerOptions): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true);
  host.jsDocParsingMode = ts.JSDocParsingMode.ParseNone;
  return host;
}

export function loadProgram(options: ProgramOptions): LoadedProgram {
  const exclude = options.exclude ?? DEFAULT_EXCLUDE;
  const keep = (sf: ts.SourceFile) =>
    !sf.isDeclarationFile &&
    !isInNodeModules(sf.fileName) &&
    !exclude.some((p) => (typeof p === 'string' ? sf.fileName.includes(p) : p.test(sf.fileName)));

  if (options.files) {
    const files = options.files.map((f) => path.resolve(f));
    const missing = files.filter((f) => !ts.sys.fileExists(f));
    if (missing.length > 0) throw new Error(`File not found: ${missing.join(', ')}`);
    const compilerOptions: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      ...REQUIRED,
    };
    const program = ts.createProgram({ rootNames: files, options: compilerOptions, host: hostFor(compilerOptions) });
    return { program, rootDir: path.resolve(options.rootDir ?? process.cwd()), sourceFiles: program.getSourceFiles().filter(keep) };
  }

  const tsconfig = path.resolve(options.project ?? 'tsconfig.json');
  if (!ts.sys.fileExists(tsconfig)) {
    throw new Error(`No tsconfig found at ${tsconfig}. Run inside a NestJS project, or pass --project <path/to/tsconfig.json>.`);
  }
  const read = ts.readConfigFile(tsconfig, ts.sys.readFile);
  if (read.error) throw new Error(`Cannot read ${tsconfig}: ${ts.flattenDiagnosticMessageText(read.error.messageText, '\n')}`);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(tsconfig), REQUIRED, tsconfig);
  if (parsed.fileNames.length === 0) throw new Error(`${tsconfig} does not include any source files.`);
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    projectReferences: parsed.projectReferences,
    host: hostFor(parsed.options),
  });
  return {
    program,
    rootDir: path.resolve(options.rootDir ?? path.dirname(tsconfig)),
    tsconfig,
    sourceFiles: program.getSourceFiles().filter(keep),
  };
}
