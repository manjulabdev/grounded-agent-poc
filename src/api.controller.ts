import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ROLES, type Role } from './agent/tools';
import { SERVICES, type Services } from './services';

interface AskBody {
  question?: unknown;
  role?: unknown;
}

interface IngestBody {
  docId?: unknown;
  markdown?: unknown;
}

@Controller()
export class ApiController {
  constructor(@Inject(SERVICES) private readonly s: Services) {}

  @Get('health')
  async health() {
    return { ok: true, model: this.s.llm.name, chunks: await this.s.store.count() };
  }

  /** Ask a question as a given staff role. Returns the answer, verified citations and the request id. */
  @Post('ask')
  @HttpCode(200)
  async ask(@Body() body: AskBody) {
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 2000) throw new BadRequestException('question must be 1 to 2000 characters');
    const role = (body.role ?? 'front_desk') as Role;
    if (!ROLES.includes(role)) throw new BadRequestException(`role must be one of ${ROLES.join(', ')}`);
    return this.s.agent.ask(question, role);
  }

  /** Queue a Markdown document for chunking and indexing. */
  @Post('documents')
  @HttpCode(202)
  async ingest(@Body() body: IngestBody) {
    const docId = typeof body.docId === 'string' ? body.docId : '';
    if (!/^[\w.-]{1,80}$/.test(docId)) throw new BadRequestException('docId: 1-80 letters, digits, dot, dash or underscore');
    if (typeof body.markdown !== 'string' || !body.markdown.trim() || body.markdown.length > 500_000) {
      throw new BadRequestException('markdown must be a non-empty string under 500 KB');
    }
    const jobId = await this.s.ingest.enqueue(docId, body.markdown);
    return { jobId, docId };
  }

  /** Every logged step of one request, in order. */
  @Get('audit/:requestId')
  audit(@Param('requestId') requestId: string) {
    return this.s.audit.byRequest(requestId);
  }
}
