import { Global, Module } from '@nestjs/common';
import { RedactingLogger } from './redacting-logger';

@Global()
@Module({
  providers: [RedactingLogger],
  exports: [RedactingLogger],
})
export class LoggerModule {}
