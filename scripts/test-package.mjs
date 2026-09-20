import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// Install the actual tarball outside the checkout. This catches missing entry
// points, declarations, metadata, and dependencies that source tests cannot.
const root = mkdtempSync(join(tmpdir(), 'ahcd-package-'));
try {
  execFileSync('npm', ['pack', '--pack-destination', root], { stdio: 'pipe' });
  const tarball = readdirSync(root).find(name => name.endsWith('.tgz'));
  assert.ok(tarball, 'npm pack did not create a tarball');
  writeFileSync(join(root, 'package.json'), '{"private":true}');
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', join(root, tarball)], {
    cwd: root, stdio: 'pipe'
  });
  const require = createRequire(join(root, 'package.json'));
  const pkgPath = require.resolve('@neiltron/ahcd/package.json');
  const pkg = require(pkgPath);
  assert.equal(pkg.name, '@neiltron/ahcd');
  const packageDir = join(root, 'node_modules', '@neiltron', 'ahcd');
  assert.match(readFileSync(join(packageDir, pkg.types), 'utf8'), /class AppleHealthCareData/);
  const cli = join(packageDir, pkg.bin.ahcd);
  assert.ok(readFileSync(cli, 'utf8').startsWith('#!/usr/bin/env node'));

  // Use a separate process so library loading cannot fall back to this repo.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { Readable } from 'node:stream';
    import { readFileSync } from 'node:fs';
    import { AppleHealthCareData } from '@neiltron/ahcd';
    const parser = new AppleHealthCareData('./library-output');
    const record = '<Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Fixture" startDate="2026-01-01 00:00:00 +0000" endDate="2026-01-01 00:00:00 +0000" unit="count/min" value="60"/>';
    await parser.parseXml(Readable.from(['<HealthData>', record.repeat(1001), '</HealthData>']));
    assert.equal(readFileSync('./library-output/HeartRate.csv', 'utf8').trimEnd().split('\\n').length, 1002);
  `], { cwd: root, stdio: 'pipe' });

  const xml = '<HealthData><Workout workoutActivityType="HKWorkoutActivityTypeWalking" startDate="2026-01-01 00:00:00 +0000" endDate="2026-01-01 00:05:00 +0000"><WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="12" unit="kcal"/></Workout></HealthData>';
  writeFileSync(join(root, 'export.xml'), xml);
  execFileSync(process.execPath, [cli, 'export.xml', '-d', 'cli-output'], { cwd: root, stdio: 'pipe' });
  assert.match(readFileSync(join(root, 'cli-output', 'Workout.csv'), 'utf8'), /HKWorkoutActivityTypeWalking/);
  assert.match(readFileSync(join(root, 'cli-output', 'WorkoutStatistics.csv'), 'utf8'), /HKQuantityTypeIdentifierActiveEnergyBurned/);
  console.log('Installed package: library, multi-batch output, declarations, and CLI pass.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
