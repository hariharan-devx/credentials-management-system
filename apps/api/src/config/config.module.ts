import { Global, Module, type DynamicModule } from '@nestjs/common';
import { parseEnv } from './env.schema';
import { ENV_CONFIG, EnvService } from './env.service';

@Global()
@Module({})
export class AppConfigModule {
  static forRoot(rawEnv: Record<string, string | undefined> = process.env): DynamicModule {
    const parsed = parseEnv(rawEnv);
    return {
      module: AppConfigModule,
      providers: [
        {
          provide: ENV_CONFIG,
          useValue: parsed,
        },
        EnvService,
      ],
      exports: [ENV_CONFIG, EnvService],
    };
  }
}
