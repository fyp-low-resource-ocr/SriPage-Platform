import { postgresTimestampTypes } from './postgres-timestamps';

describe('PostgreSQL timestamp parsing', () => {
  it('uses UTC for job creation time when measuring elapsed against worker time', () => {
    const createdAt = postgresTimestampTypes.getTypeParser(1114)(
      '2026-12-14 04:30:00.250',
    ) as Date;

    expect(createdAt.toISOString()).toBe('2026-12-14T04:30:00.250Z');
    expect(Date.parse('2026-12-14T04:30:12.750Z') - createdAt.getTime()).toBe(
      12_500,
    );
  });

  it('preserves the offsets of timestamps that already have one', () => {
    const timestamp = postgresTimestampTypes.getTypeParser(1184)(
      '2026-12-14 10:00:00+05:30',
    ) as Date;

    expect(timestamp.toISOString()).toBe('2026-12-14T04:30:00.000Z');
  });
});
