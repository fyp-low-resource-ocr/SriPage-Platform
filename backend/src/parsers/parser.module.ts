import { AgenticParser } from './agentic.parser';
import { Module } from '@nestjs/common';
import { ParserService } from './parser.service';
import { StorageModule } from '../storage/storage.module';
import { VlmParser } from './vlm.parser';
@Module({
  imports: [StorageModule],
  providers: [ParserService, VlmParser, AgenticParser],
  exports: [ParserService],
})
export class ParserModule {}
