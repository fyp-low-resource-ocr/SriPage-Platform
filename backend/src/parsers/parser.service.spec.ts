import { AgenticParser } from './agentic.parser';
import { NotFoundException } from '@nestjs/common';
import { ParserService } from './parser.service';
import { VlmParser } from './vlm.parser';
import { ConfigService } from '@nestjs/config';
import type { ObjectStorage } from '../storage/object-storage';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));

describe('ParserService', () => {
  const service = new ParserService(
    new VlmParser(new ConfigService(), {} as ObjectStorage),
    new AgenticParser(new ConfigService(), {} as ObjectStorage),
  );
  it('lists all available methods with Non-VLM first as the default', () => {
    expect(service.list()).toEqual([
      { method: 'non-vlm', supportedRuntimes: ['cpu'] },
      { method: 'vlm', supportedRuntimes: ['cpu'] },
      { method: 'agentic', supportedRuntimes: ['cpu'] },
    ]);
  });
  it('rejects unknown methods', () => {
    expect(() => service.get('missing')).toThrow(NotFoundException);
  });
});
