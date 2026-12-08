import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const port = process.env.PORT ?? 3110;

  await app.listen(port);

  console.log(`edr-fop-closure-mock is listening on http://localhost:${port}`);
}
void bootstrap();
