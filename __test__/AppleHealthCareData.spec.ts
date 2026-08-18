import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { createReadStream, rmSync } from 'fs';
import { AppleHealthCareData } from '../src/AppleHealthCareData';
import { Readable } from 'stream';

describe('AppleHealthCareData', () => {
  let ahcd: AppleHealthCareData;

  beforeEach(() => {
    ahcd = new AppleHealthCareData('__test__/export');
  });

  afterAll(() => {
    // Clean up the test output directory
    rmSync('__test__/export', { recursive: true, force: true });
  });

  it('constructor() can create new instance', () => {
    expect(ahcd).not.toBeNull();
    expect(ahcd).toBeInstanceOf(AppleHealthCareData);
  });

  it('parseXml() can parse XML and create results', async () => {
    const xmlStream = createReadStream('__test__/export.xml');
    await ahcd.parseXml(xmlStream);

    // Test the results through public methods
    const keys = ahcd.keys();
    expect(keys).toContain('HeartRate');
    expect(keys).toContain('BodyMassIndex');
    expect(keys).toContain('BloodPressureSystolic');
    expect(keys).toContain('BloodPressureDiastolic');
    expect(keys).toContain('Workout');

    // Test CSV generation
    ahcd.writeCsvs();
    expect(ahcd.csv('HeartRate')).not.toBeUndefined();
    expect(ahcd.csv('BodyMassIndex')).not.toBeUndefined();
    expect(ahcd.csv('BloodPressureSystolic')).not.toBeUndefined();
    expect(ahcd.csv('BloodPressureDiastolic')).not.toBeUndefined();
    expect(ahcd.csv('Workout')).not.toBeUndefined();
  });

  it('parseXml() can handle streaming data in chunks', async () => {
    // Create a custom readable stream that emits data in chunks
    const xmlContent = await new Promise<string>((resolve) => {
      const stream = createReadStream('__test__/export.xml');
      let data = '';
      stream.on('data', (chunk) => (data += chunk));
      stream.on('end', () => resolve(data));
    });

    const chunkSize = 100; // Small chunks to test streaming
    const chunks: string[] = [];
    for (let i = 0; i < xmlContent.length; i += chunkSize) {
      chunks.push(xmlContent.slice(i, i + chunkSize));
    }

    const stream = new Readable({
      read() {
        const chunk = chunks.shift();
        if (chunk) {
          this.push(chunk);
        } else {
          this.push(null);
        }
      },
    });

    await ahcd.parseXml(stream);

    // Verify the results are the same as with normal file reading
    const keys = ahcd.keys();
    expect(keys).toContain('HeartRate');
    expect(keys).toContain('BodyMassIndex');
    expect(keys).toContain('BloodPressureSystolic');
    expect(keys).toContain('BloodPressureDiastolic');
    expect(keys).toContain('Workout');
  });

  it('parseXml() can handle streaming errors', async () => {
    const errorStream = new Readable({
      read() {
        // Push some data first to ensure the parser is initialized
        this.push('<HealthData>');
        // Then emit the error
        this.emit('error', new Error('Test error'));
      },
    });

    await expect(ahcd.parseXml(errorStream)).rejects.toThrow('Test error');
  });

  it('writeCsvs() can write from results to fill out csvs', async () => {
    const xmlStream = createReadStream('__test__/export.xml');
    await ahcd.parseXml(xmlStream);

    expect(ahcd.writeCsvs).toBeInstanceOf(Function);
    expect(ahcd.writeCsvs()).toBeInstanceOf(AppleHealthCareData);

    const expected = {
      HeartRate: 2,
      BodyMassIndex: 3,
      BloodPressureSystolic: 8,
      BloodPressureDiastolic: 2,
      Workout: 2,
    } as const;

    for (const k of Object.keys(expected)) {
      const key = k as keyof typeof expected;
      const csv = ahcd.csv(key);
      expect(csv).not.toBeUndefined();
      const lines = csv?.split('\n').filter((line) => line.trim().length > 0);
      expect(lines?.length).toEqual(expected[key]);
    }
  });

  it('csv(key) can extract csvs[key]', async () => {
    const xmlStream = createReadStream('__test__/export.xml');
    await ahcd.parseXml(xmlStream);
    ahcd.writeCsvs();

    expect(ahcd.csv).toBeInstanceOf(Function);
    expect(ahcd.csv('HeatRate')).toBeUndefined();
    expect(ahcd.csv('HeartRate')).not.toBeUndefined();
  });

  it('keys() can return all keys', async () => {
    const xmlStream = createReadStream('__test__/export.xml');
    await ahcd.parseXml(xmlStream);
    ahcd.writeCsvs();

    expect(ahcd.keys).toBeInstanceOf(Function);
    expect(ahcd.keys()).toBeInstanceOf(Array);
    expect(ahcd.keys().length).toEqual(5);
  });
});

describe('AppleHealthCareData fixes', () => {
  const outDir = '__test__/export-fixes';
  let ahcd: AppleHealthCareData;

  beforeEach(() => {
    ahcd = new AppleHealthCareData(outDir);
  });

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true });
  });

  function streamOf(xml: string): Readable {
    return Readable.from([xml]);
  }

  it('parseXml() resolves on a document with zero records', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
 <ExportDate value="2026-01-19 09:00:00 -0500"/>
</HealthData>`;

    await expect(ahcd.parseXml(streamOf(xml))).resolves.toBeUndefined();
    expect(ahcd.keys()).toEqual([]);
  });

  it('parseXml() backfills workout totals from WorkoutStatistics (iOS 16+ exports)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
 <Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="14.87" durationUnit="min" sourceName="Watch" sourceVersion="26.2" creationDate="2026-01-10 11:27:22 -0500" startDate="2026-01-10 11:12:26 -0500" endDate="2026-01-10 11:27:18 -0500">
  <MetadataEntry key="HKIndoorWorkout" value="0"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" startDate="2026-01-10 11:12:26 -0500" endDate="2026-01-10 11:27:18 -0500" sum="0.536602" unit="mi"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" startDate="2026-01-10 11:12:26 -0500" endDate="2026-01-10 11:27:18 -0500" sum="56.1244" unit="Cal"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" startDate="2026-01-10 11:12:26 -0500" endDate="2026-01-10 11:27:18 -0500" average="109.484" minimum="100" maximum="117" unit="count/min"/>
 </Workout>
</HealthData>`;

    await ahcd.parseXml(streamOf(xml));
    ahcd.writeCsvs();

    const workoutCsv = ahcd.csv('Workout');
    const [header, row] = workoutCsv.trim().split('\n');
    const columns = header.split(',');
    const values = row.split(',');
    const get = (name: string) => values[columns.indexOf(name)];

    expect(get('totalDistance')).toEqual('0.536602');
    expect(get('totalDistanceUnit')).toEqual('mi');
    expect(get('totalEnergyBurned')).toEqual('56.1244');
    expect(get('totalEnergyBurnedUnit')).toEqual('Cal');

    // Every statistic is preserved verbatim in its own file.
    const statsCsv = ahcd.csv('WorkoutStatistics');
    const statLines = statsCsv.trim().split('\n');
    expect(statLines.length).toEqual(4);
    expect(statLines[1]).toContain('HKQuantityTypeIdentifierDistanceWalkingRunning');
    expect(statLines[3]).toContain('109.484');
  });

  it('parseXml() keeps attribute-carried workout totals over statistics', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
 <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" totalDistance="5" totalDistanceUnit="km" totalEnergyBurned="300" totalEnergyBurnedUnit="kcal" sourceName="App" sourceVersion="1" creationDate="2020-08-02 19:12:44 +0900" startDate="2020-08-02 18:00:00 +0900" endDate="2020-08-02 18:30:00 +0900">
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" startDate="2020-08-02 18:00:00 +0900" endDate="2020-08-02 18:30:00 +0900" sum="4.9" unit="km"/>
 </Workout>
</HealthData>`;

    await ahcd.parseXml(streamOf(xml));
    ahcd.writeCsvs();

    const [header, row] = ahcd.csv('Workout').trim().split('\n');
    const columns = header.split(',');
    const values = row.split(',');
    expect(values[columns.indexOf('totalDistance')]).toEqual('5');
    expect(values[columns.indexOf('totalDistanceUnit')]).toEqual('km');
  });

  it('parseXml() keeps columns the first record of a type does not carry', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
 <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="SleepApp" sourceVersion="1" creationDate="2015-09-27 00:28:44 -0500" startDate="2015-09-27 00:18:43 -0500" endDate="2015-09-27 00:28:44 -0500" value="HKCategoryValueSleepAnalysisInBed"/>
 <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" sourceVersion="26.2" device="Watch7-11" creationDate="2026-01-10 07:00:00 -0500" startDate="2026-01-10 00:00:00 -0500" endDate="2026-01-10 07:00:00 -0500" value="HKCategoryValueSleepAnalysisAsleepCore"/>
</HealthData>`;

    await ahcd.parseXml(streamOf(xml));
    ahcd.writeCsvs();

    const lines = ahcd.csv('SleepAnalysis').trim().split('\n');
    const columns = lines[0].split(',');
    expect(columns).toContain('device');
    const second = lines[2].split(',');
    expect(second[columns.indexOf('device')]).toEqual('Watch7-11');
  });
});
