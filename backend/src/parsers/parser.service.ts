import { AgenticParser } from './agentic.parser';
import { Injectable, NotFoundException } from '@nestjs/common';
import { DummyNonVlmParser } from './dummy.parser';
import { PdfParser, ParserRuntime, ParserInput } from './parser.types';
import { VlmParser } from './vlm.parser';
@Injectable()
export class ParserService {
  private readonly parsers: Map<string, PdfParser>;
  constructor(vlm: VlmParser, agentic: AgenticParser) {
    this.parsers = new Map<string, PdfParser>([
      ['non-vlm', new DummyNonVlmParser()],
      ['vlm', vlm],
      ['agentic', agentic],
    ]);
  }
  private readonly initializedRuntimes = new Set<ParserRuntime>();
  list() {
    return [...this.parsers.values()].map(({ method, supportedRuntimes }) => ({
      method,
      supportedRuntimes,
    }));
  }
  get(method: string) {
    const parser = this.parsers.get(method);
    if (!parser)
      throw new NotFoundException(`Unknown parser method: ${method}`);
    return parser;
  }
  parse(method: string, runtime: ParserRuntime, input: ParserInput) {
    const parser = this.get(method);
    if (!parser.supportedRuntimes.includes(runtime))
      throw new Error(`Method ${method} does not support ${runtime}`);
    this.initializedRuntimes.add(runtime);
    return parser.parse(input);
  }
}
