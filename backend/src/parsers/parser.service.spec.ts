import { NotFoundException } from '@nestjs/common';
import { ParserService } from './parser.service';
import { VlmParser } from './vlm.parser';
import { ConfigService } from '@nestjs/config';
import type { ObjectStorage } from '../storage/object-storage';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));

describe('ParserService', () => {
  const service = new ParserService(
    new VlmParser(new ConfigService(), {} as ObjectStorage),
  );
  it('lists both available methods with Non-VLM first as the default', () => {
    expect(service.list()).toEqual([
      { method: 'non-vlm', supportedRuntimes: ['cpu'] },
      { method: 'vlm', supportedRuntimes: ['cpu'] },
    ]);
  });
  it('rejects unknown methods', () => {
    expect(() => service.get('missing')).toThrow(NotFoundException);
  });
});
