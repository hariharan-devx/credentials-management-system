import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { RedactingExceptionFilter } from './common/redacting-exception.filter';
import { RedactingLogger } from './common/redacting-logger';
import { EnvService } from './config/env.service';

export function configureHttpApp(app: INestApplication): void {
  const env = app.get(EnvService);
  const logger = app.get(RedactingLogger);

  app.useLogger(logger);
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id'],
  });
  app.useGlobalFilters(new RedactingExceptionFilter(logger, env));
}

async function bootstrap(): Promise<void> {
  const logger = new RedactingLogger();
  const app = await NestFactory.create(AppModule.register(), {
    logger,
  });
  configureHttpApp(app);
  app.enableShutdownHooks();

  const env = app.get(EnvService);
  await app.listen(env.port);
  logger.log(`Vault API listening on port ${env.port}`, 'Bootstrap');
}

if (require.main === module) {
  void bootstrap();
}
