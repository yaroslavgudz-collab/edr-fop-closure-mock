import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { RabbitModule } from './rabbit.module';
import { StateModule } from './state.module';
import { GrpcModule } from './grpc/grpc.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), StateModule, RabbitModule, GrpcModule],
  controllers: [AppController],
})
export class AppModule {}
