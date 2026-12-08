import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { config } from './config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(config.port);
  console.log(`grounded-agent-poc listening on http://localhost:${config.port} (model: ${config.llmProvider === 'anthropic' ? config.model : 'offline'})`);
}

void bootstrap();
