# @neiltron/ahcd

Convert an Apple Health `export.xml` file to CSV files with Node.js.

This fork builds on [imlunahey/ahcd](https://github.com/imlunahey/ahcd) and
[freddiefujiwara/ahcd](https://github.com/freddiefujiwara/ahcd). It retains their
MIT license and attribution.

## Package status

The first `@neiltron/ahcd` release is being prepared. The examples below apply
after it is published. Installing `@imlunahey/ahcd` does not install this fork.
The version starts at `1.0.0` in the new npm scope.

Requires Node.js 22 or later. No Rust toolchain is required.

## Output

- One CSV per supported record type, such as `HeartRate.csv`.
- `Workout.csv`, including distance and energy totals from workout attributes
  or, when absent, `WorkoutStatistics` children.
- `WorkoutStatistics.csv`, with units and workout association fields.

The parser streams the XML and writes CSV records in batches. Fixed column
schemas preserve supported attributes even if they are absent from early rows.
Dates remain strings with their source offsets.

This does not export every Apple Health element. Record names must match
`HK*TypeIdentifier*`; other identifier families are skipped. Nested metadata,
activity summaries, routes, ECG files, and clinical files are not exported.
Correlation child records are not excluded or deduplicated. Output names drop
the HealthKit prefix and remove `Apple` from the start of the shortened name.

## CLI

```bash
npx @neiltron/ahcd@1.0.0 export.xml -d ./converted-health
```

The output directory contains health data. Use a private directory. Do not point
the converter at a directory of files you need to keep: matching output files
are overwritten. Remove incomplete output after a failed conversion.

## Library

```typescript
import { createReadStream } from 'node:fs';
import { AppleHealthCareData } from '@neiltron/ahcd';

const converter = new AppleHealthCareData('./converted-health');
await converter.parseXml(createReadStream('export.xml'));
console.log(converter.keys());
// Read the generated CSV files from ./converted-health.
```

`parseXml()` writes the CSV files. Consume those files for the complete export.
The legacy `writeCsvs()` / `csv()` API exposes only the retained final batch,
not all rows of a large export.

The library and CLI currently write progress messages to stdout. Do not embed
this version directly in an MCP stdio process. Quiet mode and a logger callback
are planned before MCP integration. Synchronous batch writes can also block
the calling event loop; use a worker or child process for interactive hosts.

## Development

```bash
npm ci
npm test
npm run typecheck
npm run build
npm run test:package
```

`test:package` builds and packs the package, installs it outside the checkout,
and tests the installed library and CLI with synthetic data. It checks
multi-batch output, declarations, and workout-statistics output.

## First release

1. Review the workout fixes and packaging PR together before release. Keep the
   default branch current with the tested release commit.
2. Run all development checks above and inspect `npm pack --dry-run`.
3. A maintainer must perform the first public publish of the new package with
   npm login and 2FA: `npm publish --access public`.
4. After the package exists, configure npm Trusted Publishing and staged
   publication for later releases. Staging cannot create a new npm package.
5. Pin the released package version in downstream applications. Do not use a
   moving Git branch as a runtime dependency.

Do not publish just because the package checks pass. Complete the planned MCP
integration prerequisites before choosing which version the MCP server uses.

## License

MIT. See [LICENSE](LICENSE).
