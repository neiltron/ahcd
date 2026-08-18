import { createObjectCsvStringifier } from 'csv-writer';
import * as sax from 'sax';
import { writeFileSync, mkdirSync } from 'fs';
import { format } from 'path';
import { Readable } from 'stream';

type Header = {
  id: string;
  title: string;
};

type Result = {
  header: Header[];
  records: Record<string, string | undefined>[];
};

type Results = {
  [key: string]: Result;
};

type Csvs = {
  [key: string]: string;
};

interface SaxNode {
  name: string;
  attributes: Record<string, string>;
}

// Schemas are fixed by the DTD embedded in every export.xml, not derived from
// the first element seen. Attribute presence varies between elements of the
// same type (e.g. `device` is absent on app-sourced records but present on
// watch-sourced ones), so a first-element-derived header silently drops
// columns for every later element that carries more attributes.
const RECORD_COLUMNS = [
  'sourceName',
  'sourceVersion',
  'device',
  'unit',
  'creationDate',
  'startDate',
  'endDate',
  'value',
];

const WORKOUT_KEY = 'Workout';
const WORKOUT_COLUMNS = [
  'workoutActivityType',
  'duration',
  'durationUnit',
  'totalDistance',
  'totalDistanceUnit',
  'totalEnergyBurned',
  'totalEnergyBurnedUnit',
  'sourceName',
  'sourceVersion',
  'device',
  'creationDate',
  'startDate',
  'endDate',
];

const WORKOUT_STATISTICS_KEY = 'WorkoutStatistics';
const WORKOUT_STATISTICS_COLUMNS = [
  'workoutActivityType',
  'workoutStartDate',
  'workoutEndDate',
  'type',
  'startDate',
  'endDate',
  'average',
  'minimum',
  'maximum',
  'sum',
  'unit',
];

// Since iOS 16, watch-recorded workouts carry no totalDistance or
// totalEnergyBurned attributes; the totals live in WorkoutStatistics child
// elements (sum for cumulative quantities). These prefixes identify the
// statistics that backfill the legacy total columns.
const DISTANCE_STATISTIC_PREFIX = 'HKQuantityTypeIdentifierDistance';
const ACTIVE_ENERGY_STATISTIC = 'HKQuantityTypeIdentifierActiveEnergyBurned';

function toHeader(columns: string[]): Header[] {
  return columns.map((id) => ({ id, title: id }));
}

export class AppleHealthCareData {
  private results: Results;
  private csvs: Csvs;
  private currentRecord: Record<string, string | undefined> | null;
  private currentKey: string | null;
  private currentWorkout: Record<string, string | undefined> | null;
  private recordCount: number;
  private lastProgressUpdate: number;
  private outputDir: string;
  private batchSize: number;
  private csvWriters: { [key: string]: any };

  constructor(outputDir: string = process.cwd(), batchSize: number = 1000) {
    this.results = {};
    this.csvs = {};
    this.currentRecord = null;
    this.currentKey = null;
    this.currentWorkout = null;
    this.recordCount = 0;
    this.lastProgressUpdate = Date.now();
    this.outputDir = outputDir;
    this.batchSize = batchSize;
    this.csvWriters = {};

    // Ensure output directory exists
    mkdirSync(outputDir, { recursive: true });
  }

  private ensureResult(key: string, columns: string[]) {
    if (!this.results[key]) {
      const header = toHeader(columns);
      this.results[key] = { header, records: [] };
      this.initializeCsvWriter(key, header);
    }
  }

  private initializeCsvWriter(key: string, header: Header[]) {
    if (!this.csvWriters[key]) {
      const csvWriter = createObjectCsvStringifier({ header });
      const path = format({ dir: this.outputDir, base: `${key}.csv` });
      // Write header
      writeFileSync(path, csvWriter.getHeaderString()!, 'utf-8');
      this.csvWriters[key] = { writer: csvWriter, path };
    }
  }

  private pick(
    columns: string[],
    attributes: Record<string, string>
  ): Record<string, string | undefined> {
    const row: Record<string, string | undefined> = {};
    for (const column of columns) {
      row[column] = attributes[column];
    }
    return row;
  }

  private pushRow(key: string, row: Record<string, string | undefined>) {
    this.results[key].records.push(row);
    this.writeBatch(key);

    // Update progress every 1000 records or every 2 seconds
    this.recordCount++;
    const now = Date.now();
    if (this.recordCount % 1000 === 0 || now - this.lastProgressUpdate > 2000) {
      console.info(`Processed ${this.recordCount} records...`);
      this.lastProgressUpdate = now;
    }
  }

  private writeBatch(key: string) {
    if (this.results[key].records.length >= this.batchSize) {
      const { writer, path } = this.csvWriters[key];
      const batch = this.results[key].records.splice(0, this.batchSize);
      const csvString = writer.stringifyRecords(batch);
      writeFileSync(path, csvString, { flag: 'a' });
    }
  }

  private handleWorkoutStatistics(attributes: Record<string, string>) {
    const workout = this.currentWorkout;
    if (!workout) return;

    this.ensureResult(WORKOUT_STATISTICS_KEY, WORKOUT_STATISTICS_COLUMNS);
    const row = this.pick(WORKOUT_STATISTICS_COLUMNS, attributes);
    row.workoutActivityType = workout.workoutActivityType;
    row.workoutStartDate = workout.startDate;
    row.workoutEndDate = workout.endDate;
    this.pushRow(WORKOUT_STATISTICS_KEY, row);

    // Backfill the legacy total columns on the workout row when the export
    // supplies them only as statistics. Attribute-carried totals (pre-iOS 16
    // exports, third-party apps) win; statistics fill the gaps.
    const type = attributes.type ?? '';
    if (
      type.startsWith(DISTANCE_STATISTIC_PREFIX) &&
      attributes.sum !== undefined &&
      workout.totalDistance === undefined
    ) {
      workout.totalDistance = attributes.sum;
      workout.totalDistanceUnit = attributes.unit;
    }
    if (
      type === ACTIVE_ENERGY_STATISTIC &&
      attributes.sum !== undefined &&
      workout.totalEnergyBurned === undefined
    ) {
      workout.totalEnergyBurned = attributes.sum;
      workout.totalEnergyBurnedUnit = attributes.unit;
    }
  }

  async parseXml(xmlStream: Readable): Promise<void> {
    return new Promise((resolve, reject) => {
      const parser = sax.createStream(true, { trim: true });

      // parser.end() fires the parser's `end` event synchronously, so a
      // stream error must settle the promise before the end handler's
      // resolve can race it.
      let settled = false;
      const settleResolve = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const settleReject = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      // Add error handler for the input stream
      xmlStream.on('error', (err: Error) => {
        settleReject(err);
        parser.end();
      });

      parser.on('opentag', (node: SaxNode) => {
        if (node.name === 'Record' && node.attributes.type) {
          const match = node.attributes.type.match(/^HK.*TypeIdentifier(.+)$/);
          if (match && match[1]) {
            match[1] = match[1].replace(/^Apple/, '');
          }
          if (!match || match.length === 0) return;

          this.currentKey = match[1];
          this.ensureResult(this.currentKey, RECORD_COLUMNS);
          this.currentRecord = this.pick(RECORD_COLUMNS, node.attributes);
        } else if (node.name === 'Workout') {
          this.ensureResult(WORKOUT_KEY, WORKOUT_COLUMNS);
          this.currentWorkout = this.pick(WORKOUT_COLUMNS, node.attributes);
        } else if (node.name === 'WorkoutStatistics') {
          this.handleWorkoutStatistics(node.attributes);
        }
      });

      parser.on('closetag', (nodeName: string) => {
        if (nodeName === 'Record' && this.currentRecord && this.currentKey) {
          this.pushRow(this.currentKey, this.currentRecord);
          this.currentRecord = null;
          this.currentKey = null;
        } else if (nodeName === 'Workout' && this.currentWorkout) {
          this.pushRow(WORKOUT_KEY, this.currentWorkout);
          this.currentWorkout = null;
        }
      });

      parser.on('error', (err: Error) => {
        xmlStream.destroy();
        settleReject(err);
      });

      parser.on('end', () => {
        // Write any remaining records
        Object.keys(this.results).forEach((key) => {
          if (this.results[key].records.length > 0) {
            const { writer, path } = this.csvWriters[key];
            const csvString = writer.stringifyRecords(this.results[key].records);
            writeFileSync(path, csvString, { flag: 'a' });
            // Don't clear the records so they can be used by writeCsvs
          }
        });

        // Resolve unconditionally: a document with zero records is a
        // completed parse, not a pending one. Leaving the promise unsettled
        // hangs any caller that awaits parseXml on an empty export.
        console.info(`Finished processing ${this.recordCount} records`);
        settleResolve();
      });

      xmlStream.pipe(parser);
    });
  }

  writeCsvs() {
    console.info('Writing CSV files...');
    const keys = Object.keys(this.results);
    for (const k of keys) {
      console.info(`Writing ${k}.csv (${this.results[k].records.length} records)`);
      const csvWriter = createObjectCsvStringifier({
        header: this.results[k].header,
      });
      this.csvs[k] = csvWriter.getHeaderString() + csvWriter.stringifyRecords(this.results[k].records);
    }
    return this;
  }

  csv(key: string): string {
    return this.csvs[key];
  }

  keys(): string[] {
    return Object.keys(this.results);
  }
}
