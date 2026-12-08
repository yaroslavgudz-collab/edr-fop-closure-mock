import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { StateService } from './state.service';
import { EdrMethod, EdrScenarios, GrpcBehaviour, edrMethods } from './types';

type ScenarioBody = { scenario?: string; times?: number; data?: Record<string, unknown>; delayMs?: number; rnokpp?: string };

@Controller()
export class AppController {
  constructor(private readonly state: StateService) {}

  /** Поточні сценарії, затримки, поведінка gRPC і лічильники. */
  @Get('state')
  getState(): Record<string, unknown> {
    return { ...this.state.snapshot(), scenarios: EdrScenarios };
  }

  /**
   * Сценарій методу ЄДР. Без `times` — стійкий (до наступної зміни / reset), з `times` — одноразовий
   * на `times` наступних запитів, далі знову стійкий. З `rnokpp` — лише для запитів цього РНОКПП
   * (для `register-auto-stop` / `operation-extract` — через виданий йому `rfId` / `Code`).
   */
  @Post('control/edr/:method')
  setEdr(@Param('method') method: string, @Body() body: ScenarioBody): Record<string, unknown> {
    const m = this.method(method);
    const { scenario, times, data, delayMs, rnokpp } = body ?? {};

    if (scenario !== undefined) {
      if (!(EdrScenarios[m] as readonly string[]).includes(scenario)) {
        throw new BadRequestException(`Unknown scenario ${scenario}; allowed: ${EdrScenarios[m].join(', ')}`);
      }
      this.state.setScenario(m, { scenario, data }, times, rnokpp);
    }

    if (delayMs !== undefined) {
      this.state.setDelay(m, delayMs);
    }

    return { ok: true, state: this.state.snapshot() };
  }

  @Post('control/grpc')
  setGrpc(@Body() body: Partial<GrpcBehaviour>): Record<string, unknown> {
    return { ok: true, grpc: this.state.setGrpc(body ?? {}) };
  }

  /** `?scope=grpc` — лише поведінка gRPC (сценарії ЄДР фонових кейсів лишаються). */
  @Post('control/reset')
  reset(@Query('scope') scope?: string): { ok: true } {
    if (scope === 'grpc') this.state.resetGrpc();
    else this.state.resetBehaviour();

    return { ok: true };
  }

  /** `?scope=grpc` — лише журнал gRPC-викликів (запити ЄДР і пуші фонових кейсів лишаються). */
  @Post('control/clear')
  clear(@Query('scope') scope?: string): { ok: true } {
    if (scope === 'grpc') this.state.clearGrpcCalls();
    else this.state.clearLogs();

    return { ok: true };
  }

  @Get('requests')
  getRequests(@Query('method') method?: string): unknown {
    return this.state.getEdrRequests(method ? this.method(method) : undefined);
  }

  @Get('pushes')
  getPushes(): unknown {
    return this.state.getPushes();
  }

  @Delete('pushes')
  clearPushes(): { ok: true } {
    this.state.clearPushes();

    return { ok: true };
  }

  @Get('grpc-calls')
  getGrpcCalls(@Query('method') method?: string): unknown {
    return this.state.getGrpcCalls(method);
  }

  @Get('files')
  getFiles(): unknown {
    return this.state.listFiles();
  }

  /** Посилання з `getPresignedUrlV2` веде сюди — можна відкрити PDF. */
  @Get('files/:id')
  getFile(@Param('id') id: string, @Res() res: Response): void {
    const file = this.state.getFile(id);
    if (!file) throw new NotFoundException();
    res.setHeader('Content-Type', file.contentType ?? 'application/octet-stream');
    res.send(file.content);
  }

  private method(method: string): EdrMethod {
    if (!edrMethods.includes(method as EdrMethod)) {
      throw new BadRequestException(`Unknown EDR method ${method}; allowed: ${edrMethods.join(', ')}`);
    }

    return method as EdrMethod;
  }
}
