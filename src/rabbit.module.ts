import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { EdrListener, EXTERNAL_EXCHANGE, INTERNAL_EXCHANGE } from './edr.listener';

@Module({
  imports: [
    ConfigModule,
    RabbitMQModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const host = config.get<string>('RABBIT_HOST') ?? '127.0.0.1';
        const port = Number(config.get('RABBIT_PORT') ?? 5672);
        const username = config.get<string>('RABBIT_USERNAME') ?? 'guest';
        const password = config.get<string>('RABBIT_PASSWORD') ?? 'guest';

        return {
          uri: `amqp://${username}:${password}@${host}:${port}?heartbeat=60`,
          exchanges: [
            /**
             * `direct` — так його оголошує бекенд (`configs/queue.ts`, `ExchangeType.Direct`) і так
             * він уже існує в локальному RabbitMQ (dps-mock). Інший тип дав би PRECONDITION_FAILED.
             */
            { name: EXTERNAL_EXCHANGE, type: 'direct' },
            { name: INTERNAL_EXCHANGE, type: 'topic' },
          ],
          connectionInitOptions: { wait: true },
          channels: { default: { prefetchCount: 10, default: true } },
          enableControllerDiscovery: true,
          registerHandlers: true,
        };
      },
    }),
  ],
  providers: [EdrListener],
})
export class RabbitModule {}
