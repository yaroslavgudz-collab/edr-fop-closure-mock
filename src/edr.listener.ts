import { Injectable } from '@nestjs/common';
import { AmqpConnection, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { StateService } from './state.service';
import { buildEdrResponse } from './edr.responses';
import { EdrMethod, routingKeyOf } from './types';
import { logMessage } from './logger';

export const EXTERNAL_EXCHANGE = 'TopicExternalTaxCabinet';
export const INTERNAL_EXCHANGE = 'TopicSendNotificationPushes';

/** Власна черга мока, щоб не конкурувати з edrvv-mock за `notify-with-pushes`. */
const PUSH_QUEUE = 'edr-fop-closure-mock.notify-with-pushes';

const quorum = { arguments: { 'x-queue-type': 'quorum' } };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * ЄДР «Автоприпинення ФОП» поверх зовнішньої шини. Бекенд викликає
 * `ExternalCommunicator.receiveDirect` — синхронний RPC через `replyTo` + `correlationId`,
 * тож мок відповідає в default exchange з routingKey = `replyTo`.
 */
@Injectable()
export class EdrListener {
  constructor(
    private readonly amqp: AmqpConnection,
    private readonly state: StateService,
  ) {}

  @RabbitSubscribe({ exchange: EXTERNAL_EXCHANGE, routingKey: routingKeyOf('searchSubjects'), queue: routingKeyOf('searchSubjects'), queueOptions: quorum })
  async onSearchSubjects(message: any, amqpMsg: ConsumeMessage): Promise<void> {
    await this.handle('searchSubjects', message, amqpMsg);
  }

  @RabbitSubscribe({ exchange: EXTERNAL_EXCHANGE, routingKey: routingKeyOf('checkSubjectAutoStop'), queue: routingKeyOf('checkSubjectAutoStop'), queueOptions: quorum })
  async onCheckSubjectAutoStop(message: any, amqpMsg: ConsumeMessage): Promise<void> {
    await this.handle('checkSubjectAutoStop', message, amqpMsg);
  }

  @RabbitSubscribe({ exchange: EXTERNAL_EXCHANGE, routingKey: routingKeyOf('registerAutoStop'), queue: routingKeyOf('registerAutoStop'), queueOptions: quorum })
  async onRegisterAutoStop(message: any, amqpMsg: ConsumeMessage): Promise<void> {
    await this.handle('registerAutoStop', message, amqpMsg);
  }

  @RabbitSubscribe({ exchange: EXTERNAL_EXCHANGE, routingKey: routingKeyOf('operationExtract'), queue: routingKeyOf('operationExtract'), queueOptions: quorum })
  async onOperationExtract(message: any, amqpMsg: ConsumeMessage): Promise<void> {
    await this.handle('operationExtract', message, amqpMsg);
  }

  /** Сповіщення `notify-with-pushes` (`InternalEvents.NotifyWithPushes`). */
  @RabbitSubscribe({ exchange: INTERNAL_EXCHANGE, routingKey: '#', queue: PUSH_QUEUE, queueOptions: quorum })
  onPush(message: unknown, amqpMsg: ConsumeMessage): void {
    this.state.capturePush({ receivedAt: new Date().toISOString(), routingKey: amqpMsg?.fields?.routingKey, message });
    logMessage('[PUSH] notify-with-pushes', message, amqpMsg?.fields?.routingKey);
  }

  /** РНОКПП, до якого належить запит: напряму або через видані раніше rfId / Code. */
  private rnokppOf(method: EdrMethod, request: any): string | undefined {
    if (method === 'searchSubjects') return request?.code;
    if (method === 'checkSubjectAutoStop') return request?.rnokpp;
    if (method === 'registerAutoStop') return this.state.rnokppOfRfId(request?.rfId);

    return this.state.rnokppOfCode(request?.code);
  }

  private async handle(method: EdrMethod, message: any, amqpMsg: ConsumeMessage): Promise<void> {
    const { uuid, request } = message?.payload ?? {};
    const rnokpp = this.rnokppOf(method, request);
    const plan = this.state.takeScenario(method, rnokpp);
    const { replyTo, correlationId } = amqpMsg.properties;

    this.state.captureEdrRequest({
      method,
      receivedAt: new Date().toISOString(),
      scenario: plan.scenario,
      rnokpp,
      correlationId,
      request,
    });
    logMessage(`[EDR] ${method} request (scenario: ${plan.scenario})`, request, routingKeyOf(method));

    if (!replyTo || !correlationId) {
      console.warn('No replyTo/correlationId — nothing to reply to');

      return;
    }

    const built = buildEdrResponse(method, plan, request, {
      nextRfId: () => this.state.nextRfId(),
      nextOpId: () => this.state.nextOpId(),
      nextCode: () => this.state.nextCode(),
    });

    if (built.kind === 'response' && rnokpp) {
      const r = built.response as { rfId?: unknown; Code?: unknown };
      if (method === 'checkSubjectAutoStop' && typeof r?.rfId === 'number') this.state.linkRfId(r.rfId, rnokpp);
      if (method === 'registerAutoStop' && typeof r?.Code === 'number') this.state.linkCode(r.Code, rnokpp);
    }

    if (built.kind === 'timeout') {
      console.warn(`[EDR] ${method}: simulating timeout — no reply`);

      return;
    }

    const delayMs = this.state.getDelay(method);
    if (delayMs > 0) {
      await sleep(delayMs);
    }

    const envelope = { event: message?.event, meta: { date: new Date().toISOString() } };
    const body =
      built.kind === 'error'
        ? { ...envelope, payload: { uuid, error: { http_code: built.httpCode, message: built.message } } }
        : built.kind === 'noResponse'
          ? { ...envelope, payload: { uuid } }
          : { ...envelope, payload: { uuid, response: built.response } };

    await this.amqp.publish('', replyTo, body, { correlationId });

    logMessage(`[EDR] ${method} reply`, body, replyTo);
  }
}
