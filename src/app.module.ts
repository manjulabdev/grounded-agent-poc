import { Module } from '@nestjs/common';
import { ApiController } from './api.controller';
import { config } from './config';
import { createServices, SERVICES } from './services';

@Module({
  controllers: [ApiController],
  providers: [
    {
      provide: SERVICES,
      useFactory: async () => {
        const services = await createServices();
        if (config.seedOnStart && (await services.store.count()) === 0) {
          await services.ingest.ingestDir(config.corpusDir);
        }
        return services;
      },
    },
  ],
})
export class AppModule {}
