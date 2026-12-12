// Bundles and runs the test files in tests/.
//   npm test                 → every test except the slow TikZ/LaTeX render ones
//   npm test -- mathEngine   → only tests whose name contains "mathEngine"
//   npm test -- --all        → everything, including the slow ones
import esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(root, 'tests');
const SLOW = new Set(['render', 'tikzjaxRender']);

const args = process.argv.slice(2);
const all = args.includes('--all');
const filters = args.filter(a => !a.startsWith('--'));

const names = fs.readdirSync(testsDir)
	.filter(f => f.endsWith('.test.ts'))
	.map(f => f.slice(0, -'.test.ts'.length))
	.filter(name => filters.length
		? filters.some(f => name.toLowerCase().includes(f.toLowerCase()))
		: all || !SLOW.has(name))
	.sort();

if (names.length === 0) {
	console.error(`No tests match ${filters.join(', ')}`);
	process.exit(1);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'math-plotter-tests-'));
const failed = [];
for (const name of names) {
	const outfile = path.join(outDir, `${name}.js`);
	try {
		await esbuild.build({
			entryPoints: [path.join(testsDir, `${name}.test.ts`)],
			bundle: true,
			platform: 'node',
			outfile,
			loader: { '.woff2': 'dataurl' },
			logLevel: 'error',
		});
	} catch {
		failed.push(name);
		continue;
	}
	const result = spawnSync(process.execPath, [outfile], { cwd: root, encoding: 'utf8' });
	if (result.status === 0) {
		console.log(`✓ ${name}`);
	} else {
		failed.push(name);
		console.log(`✗ ${name}`);
		process.stdout.write(result.stdout ?? '');
		process.stderr.write(result.stderr ?? '');
	}
}
fs.rmSync(outDir, { recursive: true, force: true });

console.log(`\n${names.length - failed.length}/${names.length} test files passed`);
process.exit(failed.length ? 1 : 0);
