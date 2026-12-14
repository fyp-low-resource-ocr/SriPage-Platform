import { types as pgTypes } from 'pg';

const types = pgTypes as {
  builtins: { TIMESTAMP: number; TIMESTAMPTZ: number };
  getTypeParser(
    oid: number,
    format?: 'text' | 'binary',
  ): (value: string | Buffer) => unknown;
};

// Existing job columns store UTC wall-clock values without an offset.
// Read them as UTC even when the API or worker runs in a different timezone.
export const postgresTimestampTypes = {
  getTypeParser(oid: number, format: 'text' | 'binary' = 'text') {
    if (oid !== types.builtins.TIMESTAMP || format !== 'text') {
      return types.getTypeParser(oid, format);
    }

    const parseWithOffset = types.getTypeParser(types.builtins.TIMESTAMPTZ);
    return (value: string) =>
      parseWithOffset(value.replace(/(\d)( BC)?$/, '$1+00$2'));
  },
};
