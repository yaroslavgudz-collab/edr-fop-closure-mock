import { Injectable } from '@nestjs/common';
import {
  CapturedEdrRequest,
  CapturedGrpcCall,
  CapturedPush,
  EdrMethod,
  GrpcBehaviour,
  ScenarioPlan,
  StoredFile,
  defaultGrpcBehaviour,
  edrMethods,
} from './types';

const MAX_LOG = 500;

const okPlan = (): ScenarioPlan => ({ scenario: 'ok' });

const capped = <T>(list: T[], item: T): T[] => [item, ...list].slice(0, MAX_LOG);

/**
 * Спільний стан мока: сценарії ЄДР (стійкі + одноразові), затримки, журнали запитів,
 * перехоплені пуші, поведінка gRPC-заглушок і «завантажені» файли.
 */
@Injectable()
export class StateService {
  private defaults: Record<EdrMethod, ScenarioPlan> = this.initDefaults();

  private queues: Record<EdrMethod, ScenarioPlan[]> = this.initQueues();

  private delays: Record<EdrMethod, number> = this.initDelays();

  private edrRequests: CapturedEdrRequest[] = [];

  private pushes: CapturedPush[] = [];

  private grpcCalls: CapturedGrpcCall[] = [];

  private grpc: GrpcBehaviour = defaultGrpcBehaviour();

  private readonly files = new Map<string, StoredFile>();

  /** Сценарії для конкретного РНОКПП — щоб паралельні кейси не заважали один одному. */
  private byRnokpp = new Map<string, { defaults: Partial<Record<EdrMethod, ScenarioPlan>>; queues: Partial<Record<EdrMethod, ScenarioPlan[]>> }>();

  private readonly rnokppByRfId = new Map<number, string>();

  private readonly rnokppByCode = new Map<number, string>();

  private codeSeq = 500000000;

  private rfIdSeq = 900000;

  private opIdSeq = 700000;

  /* --- ЄДР ----------------------------------------------------------------------------- */

  setScenario(method: EdrMethod, plan: ScenarioPlan, times?: number, rnokpp?: string): void {
    if (rnokpp) {
      const entry = this.byRnokpp.get(rnokpp) ?? { defaults: {}, queues: {} };
      if (times && times > 0) {
        entry.queues[method] = [...(entry.queues[method] ?? []), ...Array.from({ length: times }, () => plan)];
      } else {
        entry.defaults[method] = plan;
      }
      this.byRnokpp.set(rnokpp, entry);

      return;
    }

    if (times && times > 0) {
      this.queues[method] = [...this.queues[method], ...Array.from({ length: times }, () => plan)];

      return;
    }

    this.defaults[method] = plan;
  }

  /** Бере одноразовий сценарій із черги, інакше — стійкий. */
  takeScenario(method: EdrMethod, rnokpp?: string): ScenarioPlan {
    const own = rnokpp ? this.byRnokpp.get(rnokpp) : undefined;
    if (own) {
      const [ownNext, ...ownRest] = own.queues[method] ?? [];
      if (ownNext) {
        own.queues[method] = ownRest;

        return ownNext;
      }
      const ownDefault = own.defaults[method];
      if (ownDefault) {
        return ownDefault;
      }
    }

    const [next, ...rest] = this.queues[method];
    if (next) {
      this.queues[method] = rest;

      return next;
    }

    return this.defaults[method];
  }

  setDelay(method: EdrMethod, delayMs: number): void {
    this.delays[method] = Math.max(0, Math.trunc(delayMs));
  }

  getDelay(method: EdrMethod): number {
    return this.delays[method];
  }

  captureEdrRequest(item: CapturedEdrRequest): void {
    this.edrRequests = capped(this.edrRequests, item);
  }

  getEdrRequests(method?: EdrMethod): CapturedEdrRequest[] {
    return method ? this.edrRequests.filter((r) => r.method === method) : this.edrRequests;
  }

  nextRfId(): number {
    this.rfIdSeq += 1;

    return this.rfIdSeq;
  }

  nextCode(): number {
    this.codeSeq += 1;

    return this.codeSeq;
  }

  linkRfId(rfId: number, rnokpp: string): void {
    this.rnokppByRfId.set(rfId, rnokpp);
  }

  linkCode(code: number, rnokpp: string): void {
    this.rnokppByCode.set(code, rnokpp);
  }

  rnokppOfRfId(rfId: number): string | undefined {
    return this.rnokppByRfId.get(rfId);
  }

  rnokppOfCode(code: number): string | undefined {
    return this.rnokppByCode.get(code);
  }

  nextOpId(): number {
    this.opIdSeq += 1;

    return this.opIdSeq;
  }

  /* --- Пуші ---------------------------------------------------------------------------- */

  capturePush(item: CapturedPush): void {
    this.pushes = capped(this.pushes, item);
  }

  getPushes(): CapturedPush[] {
    return this.pushes;
  }

  clearPushes(): void {
    this.pushes = [];
  }

  /* --- gRPC ---------------------------------------------------------------------------- */

  getGrpc(): GrpcBehaviour {
    return this.grpc;
  }

  setGrpc(patch: Partial<GrpcBehaviour>): GrpcBehaviour {
    this.grpc = { ...this.grpc, ...patch, delays: { ...this.grpc.delays, ...(patch.delays ?? {}) } };

    return this.grpc;
  }

  captureGrpcCall(item: CapturedGrpcCall): void {
    this.grpcCalls = capped(this.grpcCalls, item);
  }

  getGrpcCalls(method?: string): CapturedGrpcCall[] {
    return method ? this.grpcCalls.filter((c) => c.method === method) : this.grpcCalls;
  }

  /* --- Файли --------------------------------------------------------------------------- */

  saveFile(file: StoredFile): void {
    this.files.set(file.id, file);
  }

  getFile(id: string): StoredFile | undefined {
    return this.files.get(id);
  }

  deleteFile(id: string): boolean {
    return this.files.delete(id);
  }

  listFiles(): Omit<StoredFile, 'content'>[] {
    return [...this.files.values()].map(({ content: _content, ...rest }) => rest);
  }

  /* --- Скидання ------------------------------------------------------------------------ */

  /** Скидає сценарії, затримки й поведінку gRPC. Журнали лишаються. */
  resetBehaviour(): void {
    this.defaults = this.initDefaults();
    this.queues = this.initQueues();
    this.delays = this.initDelays();
    this.grpc = defaultGrpcBehaviour();
    this.byRnokpp.clear();
  }

  resetGrpc(): void {
    this.grpc = defaultGrpcBehaviour();
  }

  clearGrpcCalls(): void {
    this.grpcCalls = [];
  }

  /** Очищає журнали запитів, пушів і викликів. Файли лишаються. */
  clearLogs(): void {
    this.edrRequests = [];
    this.pushes = [];
    this.grpcCalls = [];
  }

  snapshot(): Record<string, unknown> {
    return {
      edr: Object.fromEntries(
        edrMethods.map((m) => [m, { default: this.defaults[m], queued: this.queues[m], delayMs: this.delays[m] }]),
      ),
      grpc: this.grpc,
      byRnokpp: Object.fromEntries(this.byRnokpp),
      counts: {
        edrRequests: this.edrRequests.length,
        pushes: this.pushes.length,
        grpcCalls: this.grpcCalls.length,
        files: this.files.size,
      },
    };
  }

  private initDefaults(): Record<EdrMethod, ScenarioPlan> {
    return Object.fromEntries(edrMethods.map((m) => [m, okPlan()])) as Record<EdrMethod, ScenarioPlan>;
  }

  private initQueues(): Record<EdrMethod, ScenarioPlan[]> {
    return Object.fromEntries(edrMethods.map((m) => [m, []])) as unknown as Record<EdrMethod, ScenarioPlan[]>;
  }

  private initDelays(): Record<EdrMethod, number> {
    return Object.fromEntries(edrMethods.map((m) => [m, 0])) as Record<EdrMethod, number>;
  }
}
