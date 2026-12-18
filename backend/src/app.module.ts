import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JobsModule } from './jobs/jobs.module';
import { ParserModule } from './parsers/parser.module';
import { QueueModule } from './queue/queue.module';
import { StorageModule } from './storage/storage.module';
import { postgresTimestampTypes } from './postgres-timestamps';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.getOrThrow<string>('DATABASE_URL'),
        autoLoadEntities: true,
        synchronize: config.get('DB_SYNCHRONIZE', 'true') === 'true',
        extra: {
          options: '-c timezone=UTC',
          types: postgresTimestampTypes,
        },
      }),
    }),
    StorageModule,
    QueueModule,
    ParserModule,
    JobsModule,
  ],
})
export class AppModule {}
