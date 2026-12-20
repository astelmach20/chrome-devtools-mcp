// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * Compiles standalone native executables for `chrome-devtools-mcp` and
 * `chrome-devtools` using Bun v1.5's ahead-of-time compiler (`bun compile`).
 *
 * Staging only `src/` into a clean temporary directory prevents third-party
 * dynamic imports from pulling `tests/` into the production binary.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface CompileOptions {
  genDir: string;
  outDir: string;
  aot: boolean;
  trim: boolean;
  target?: string;
  only?: 'mcp' | 'cli';
}

function parseArgs(argv: string[]): CompileOptions {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  let genDir = '';
  let outDir = path.join(repoRoot, 'dist');
  let aot = true;
  let trim = true;
  let target: string | undefined;
  let only: 'mcp' | 'cli' | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--gen-dir' && argv[i + 1]) {
      genDir = path.resolve(argv[++i]);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    } else if (arg === '--target' && argv[i + 1]) {
      target = argv[++i];
    } else if (arg === '--only' && argv[i + 1]) {
      const value = argv[++i];
      if (value !== 'mcp' && value !== 'cli') {
        throw new Error(`Invalid --only value "${value}". Use "mcp" or "cli".`);
      }
      only = value;
    } else if (arg === '--no-aot') {
      aot = false;
    } else if (arg === '--no-trim') {
      trim = false;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: bun scripts/bun-compile.ts [options]',
          '',
          'Options:',
          '  --gen-dir <dir>   Path to GN-generated for_agents output directory',
          '  --out-dir <dir>   Output directory for compiled executables (default: ./dist)',
          '  --target <target> Cross-compile target (e.g. bun-darwin-arm64, bun-linux-x64)',
          '  --only <mcp|cli>  Build only the MCP server or only the CLI binary',
          '  --no-aot          Bundle bytecode instead of AOT native machine code',
          '  --no-trim         Skip Bun runtime API trimming',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  if (!genDir) {
    const candidates = [
      path.resolve(repoRoot, '../out/Default/gen/for_agents'),
      path.resolve(repoRoot, 'out/Default/gen/for_agents'),
      path.resolve(repoRoot, '../devtools-frontend/out/Default/gen/for_agents'),
    ];
    for (const candidate of candidates) {
      if (
        fs.existsSync(path.join(candidate, 'src/bin/chrome-devtools-mcp.js'))
      ) {
        genDir = candidate;
        break;
      }
    }
  }

  if (
    !genDir ||
    !fs.existsSync(path.join(genDir, 'src/bin/chrome-devtools-mcp.js'))
  ) {
    throw new Error(
      'Could not find GN build output (src/bin/chrome-devtools-mcp.js). Run `bun run build` first or pass --gen-dir <path>.',
    );
  }

  return {genDir, outDir, aot, trim, target, only};
}

function findNodeModules(repoRoot: string, genDir: string): string {
  const candidates = [
    path.join(repoRoot, 'node_modules'),
    path.join(genDir, 'node_modules'),
    path.resolve(genDir, '../../../../for_agents/node_modules'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not locate node_modules for bundling.');
}

async function runCompile(
  stageDir: string,
  entrypoint: string,
  outfile: string,
  assets: string[],
  options: CompileOptions,
): Promise<void> {
  const args = [
    'bun',
    'compile',
    '--no-script',
    '--external',
    '/bundled/*',
    '--outfile',
    outfile,
  ];
  if (!options.aot) {
    args.push('--no-aot');
  }
  if (options.trim) {
    args.push('--trim');
  }
  if (options.target) {
    args.push('--target', options.target);
  }
  for (const asset of assets) {
    if (fs.existsSync(path.join(stageDir, asset))) {
      args.push('--asset', asset);
    }
  }
  args.push(entrypoint);

  const startedAt = performance.now();
  const proc = Bun.spawn(args, {
    cwd: stageDir,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    throw new Error(
      `bun compile failed for ${entrypoint} with exit code ${exitCode}`,
    );
  }
  const stat = fs.statSync(outfile);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
  const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(2);
  console.log(`Built ${outfile} (${sizeMb} MB) in ${elapsedSec}s`);
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const options = parseArgs(process.argv.slice(2));
  const nodeModulesDir = findNodeModules(repoRoot, options.genDir);

  fs.mkdirSync(options.outDir, {recursive: true});
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdt-mcp-bun-stage-'));

  try {
    fs.cpSync(path.join(options.genDir, 'src'), path.join(stageDir, 'src'), {
      recursive: true,
    });
    fs.copyFileSync(
      path.join(repoRoot, 'package.json'),
      path.join(stageDir, 'package.json'),
    );
    fs.symlinkSync(nodeModulesDir, path.join(stageDir, 'node_modules'));

    if (!options.only || options.only === 'mcp') {
      await runCompile(
        stageDir,
        'src/bin/chrome-devtools-mcp.js',
        path.join(options.outDir, 'chrome-devtools-mcp'),
        [
          'src/third_party/issue-descriptions',
          'src/third_party/devtools-formatter-worker.js',
          'src/third_party/devtools-heap-snapshot-worker.js',
          'src/third_party/lighthouse-devtools-mcp-bundle.js',
        ],
        options,
      );
    }

    if (!options.only || options.only === 'cli') {
      await runCompile(
        stageDir,
        'src/bin/chrome-devtools.js',
        path.join(options.outDir, 'chrome-devtools'),
        [],
        options,
      );
    }
  } finally {
    fs.rmSync(stageDir, {recursive: true, force: true});
  }
}

await main();
