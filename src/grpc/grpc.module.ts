import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { GrpcStubService } from './grpc.service';

@Module({ imports: [ConfigModule], providers: [GrpcStubService] })
export class GrpcModule {}
