#!/usr/bin/env node
/**
 * 生成/更新 index.json 中当前版本的 Git 条目。
 * 用法：node scripts/sync-index.mjs [--version 0.1.0]
 * 版本未指定时使用 package.json 的 version；commit 使用当前 git HEAD（必须是已提交状态）。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const argIndex = process.argv.indexOf('--version');
const version = argIndex !== -1 && process.argv[argIndex + 1]
  ? process.argv[argIndex + 1]
  : pkg.version;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const repoUrl = 'https://github.com/leochen-g/dsh-wms-plugin';
const indexPath = resolve(root, 'index.json');
const index = JSON.parse(await readFile(indexPath, 'utf8'));
const plugin = index.plugins.find((entry) => entry.name === pkg.name);
if (!plugin) throw new Error(`plugin ${pkg.name} not found in index.json`);
const existing = plugin.versions.find((entry) => entry.version === version);
const entry = {
  version,
  publishTimestamp: Math.floor(Date.now() / 1000),
  source: { type: 'git', url: repoUrl, commit },
  engines: { dsh: pkg.engines?.dsh ?? '>=0.2.0-rc.2' },
};
if (existing) Object.assign(existing, entry);
else plugin.versions.unshift(entry);
await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
console.log(`index.json updated: ${pkg.name}@${version} <- ${commit.slice(0, 12)}`);
