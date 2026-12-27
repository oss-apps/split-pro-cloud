import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import ts from 'typescript';

import type * as AddStore from '~/store/addStore';

const SRC = path.resolve('src');
const LIMIT = /export const MAX_AMOUNT_CENTS = [\d_]+;/;

/**
 * The add form's store as if any amount could be stored: the same source, compiled again with its
 * own state and no int4 limit. What it owes everyone is what the real store must save, or refuse.
 */
export const loadLimitlessStore = (): typeof AddStore => {
  const packages = createRequire(path.resolve('package.json'));
  const loaded = new Map<string, { exports: unknown }>();

  const load = (file: string): unknown => {
    const cached = loaded.get(file);
    if (cached) {
      return cached.exports;
    }
    let source = readFileSync(file, 'utf8');
    if (path.join(SRC, 'utils/numbers.ts') === file) {
      if (!LIMIT.test(source)) {
        throw new Error('MAX_AMOUNT_CENTS moved: the limitless store would have the limit');
      }
      source = source.replace(LIMIT, 'export const MAX_AMOUNT_CENTS = Number.MAX_SAFE_INTEGER;');
    }
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    const loadedModule = { exports: {} as unknown };
    loaded.set(file, loadedModule);
    const requireFrom = (name: string) => {
      if (!/^[~.]/.test(name)) {
        return packages(name) as unknown;
      }
      const target = name.startsWith('~/')
        ? path.join(SRC, name.slice(2))
        : path.resolve(path.dirname(file), name);
      return load([`${target}.ts`, path.join(target, 'index.ts')].find(existsSync) ?? target);
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function('exports', 'require', 'module', outputText)(
      loadedModule.exports,
      requireFrom,
      loadedModule,
    );
    return loadedModule.exports;
  };

  return load(path.join(SRC, 'store/addStore.ts')) as typeof AddStore;
};
