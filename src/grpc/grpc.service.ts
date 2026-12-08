/* eslint-disable @typescript-eslint/no-explicit-any */
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { Server, ServerError, Status, createServer } from 'nice-grpc';
import { AuthServiceDefinition } from '@diia-inhouse/auth-service-client';
import { DiiaSignaturePrivateDefinition } from '@diia-inhouse/diia-signature-service-client';
import { FileDefinition } from '@diia-inhouse/file-service-client';
import { SupergenDefinition } from '@diia-inhouse/super-gen-client';
import { UserServiceDefinition } from '@diia-inhouse/user-service-client';
import { StateService } from '../state.service';
import { stubPdfBase64 } from '../edr.responses';
import { buildImpl } from './buildImpl';
import { logMessage } from '../logger';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const statusByHttp: Record<number, Status> = {
  400: Status.INVALID_ARGUMENT,
  401: Status.UNAUTHENTICATED,
  403: Status.PERMISSION_DENIED,
  404: Status.NOT_FOUND,
  500: Status.INTERNAL,
  503: Status.UNAVAILABLE,
};

/**
 * Помилка в тому вигляді, як її віддає сервіс на `diia-app`: трейлер `original-error`,
 * з якого клієнт бекенду відновлює `ApiError` (`getCode()`, `getType()`).
 * Патерн: edrvv-mock `hasValidTaxpayerCardV2`.
 */
const apiError = (context: any, code: number, message: string, type = 'operated'): never => {
  context?.trailer?.set(
    'original-error',
    JSON.stringify({ name: 'ApiError', message: encodeURIComponent(message), code, type, data: {} }),
  );

  throw new ServerError(statusByHttp[code] ?? Status.INTERNAL, message);
};

const identityTypes = new Set(['internal-passport', 'foreign-passport', 'residence-permit-permanent', 'residence-permit-temporary']);

/**
 * gRPC-заглушки всіх платформних залежностей `_private_amedia-fop-closure-be` (`src/deps/index.ts`).
 * Реалізовані поверх `*Definition` із npm-клієнтів тих самих версій, що в бекенді.
 */
@Injectable()
export class GrpcStubService implements OnModuleInit, OnModuleDestroy {
  private readonly servers: Server[] = [];

  constructor(
    private readonly state: StateService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    const port = (name: string, def: number): number => Number(this.config.get(name) ?? def);

    await this.start(AuthServiceDefinition, 'AuthService', port('GRPC_AUTH_SERVICE_PORT', 5811), this.authImpl());
    await this.start(DiiaSignaturePrivateDefinition, 'DiiaSignaturePrivate', port('GRPC_DIIA_SIGNATURE_SERVICE_PORT', 5812), this.signatureImpl());
    await this.start(FileDefinition, 'File', port('GRPC_FILE_SERVICE_PORT', 5813), this.fileImpl());
    await this.start(SupergenDefinition, 'Supergen', port('GRPC_SUPERGEN_SERVICE_PORT', 5814), this.supergenImpl());
    await this.start(UserServiceDefinition, 'UserService', port('GRPC_USER_SERVICE_PORT', 5815), this.userImpl());
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.servers.map((server) => server.shutdown()));
  }

  private async start(definition: any, name: string, port: number, impl: Record<string, any>): Promise<void> {
    const server = createServer();
    const wrapped = Object.fromEntries(
      Object.entries(impl).map(([method, fn]) => [method, this.wrap(name, method, fn)]),
    );

    server.add(definition, buildImpl(definition, wrapped) as any);
    await server.listen(`0.0.0.0:${port}`);
    this.servers.push(server);
    console.log(`[gRPC stub] ${name} listening on :${port}`);
  }

  /** Затримка з `delays[method]` + журнал виклику з результатом. */
  private wrap(service: string, method: string, fn: (req: any, ctx: any) => Promise<any> | any) {
    return async (request: any, context: any) => {
      const delay = this.state.getGrpc().delays[method] ?? 0;
      if (delay > 0) {
        await sleep(delay);
      }

      const at = new Date().toISOString();
      const loggable = this.loggable(request);
      try {
        const result = await fn(request, context);
        this.state.captureGrpcCall({ at, service, method, outcome: 'ok', request: loggable });
        logMessage(`[gRPC] ${service}.${method} ok`, loggable);

        return result;
      } catch (err: any) {
        this.state.captureGrpcCall({ at, service, method, outcome: `error: ${err?.message}`, request: loggable });
        logMessage(`[gRPC] ${service}.${method} error`, { message: err?.message });
        throw err;
      }
    };
  }

  private loggable(request: any): unknown {
    return JSON.parse(
      JSON.stringify(request ?? {}, (key, value) => {
        if (value && value.type === 'Buffer' && Array.isArray(value.data)) return `<buffer ${value.data.length}b>`;
        if (typeof value === 'string' && value.length > 20000) return `${value.slice(0, 80)}…(${value.length})`;

        return value;
      }),
    );
  }

  private authImpl(): Record<string, any> {
    return {
      verifyUserAuthStepSuccessfulV2: (_req: any, ctx: any) => {
        if (this.state.getGrpc().authVerifyStep === 'fail') apiError(ctx, 403, 'Auth step is not successful');

        return {};
      },
      completeUserAuthStepsV2: (_req: any, ctx: any) => {
        if (this.state.getGrpc().authCompleteSteps === 'fail') apiError(ctx, 500, 'Failed to complete auth steps', 'unoperated');

        return {};
      },
      hasAuthSchemaActiveMethod: (_req: any, ctx: any) => {
        const b = this.state.getGrpc().authNfcActive;
        if (b === 'fail') apiError(ctx, 500, 'Auth schema check failed', 'unoperated');

        return { active: b === 'true' };
      },
    };
  }

  private signatureImpl(): Record<string, any> {
    return {
      hasDiiaIdIdentifierV2: (_req: any, ctx: any) => {
        const b = this.state.getGrpc().diiaIdExists;
        if (b === 'forbidden') apiError(ctx, 403, 'Forbidden');
        if (b === 'fail') apiError(ctx, 500, 'Diia signature is unavailable', 'unoperated');

        return { hasDiiaIdIdentifierResult: b === 'true' };
      },
      hashFilesToSignV3: (req: any, ctx: any) => {
        if (this.state.getGrpc().signHash === 'fail') apiError(ctx, 500, 'Failed to hash files', 'unoperated');

        return {
          hashedFiles: (req.files ?? []).map((f: any) => ({
            name: f.name,
            hash: createHash('sha256').update(String(f.file ?? '')).digest('base64'),
          })),
        };
      },
      validateHashSignaturesV1: (req: any, ctx: any) => {
        if (this.state.getGrpc().signValidate === 'fail') apiError(ctx, 422, 'Signature is invalid');

        return { checkResults: (req.files ?? []).map((f: any) => ({ name: f.name, checked: true })) };
      },
    };
  }

  private fileImpl(): Record<string, any> {
    return {
      uploadPrivateFile: (req: any, ctx: any) => {
        if (this.state.getGrpc().fileUpload === 'fail') apiError(ctx, 500, 'Simulated file upload failure', 'unoperated');

        const id = randomUUID();
        const content = Buffer.from(req.data ?? []);
        this.state.saveFile({ id, fileName: req.fileName, contentType: req.contentType, size: content.length, content, uploadedAt: new Date().toISOString() });

        return { id };
      },
      getPresignedUrlV2: (req: any, ctx: any) => {
        if (this.state.getGrpc().filePresign === 'fail') apiError(ctx, 500, 'Simulated presign failure', 'unoperated');
        const port = this.config.get('PORT') ?? 3110;

        return { url: `http://localhost:${port}/files/${req.id}` };
      },
      downloadFileV3: (req: any, ctx: any) => {
        const b = this.state.getGrpc().fileDownload;
        if (b === 'fail') apiError(ctx, 500, 'Simulated download failure', 'unoperated');
        const file = this.state.getFile(req.id);
        if (b === 'notFound' || !file) apiError(ctx, 404, `File ${req.id} not found`);

        return { content: file!.content };
      },
      deleteStorageFile: (req: any, ctx: any) => {
        const b = this.state.getGrpc().fileDelete;
        if (b === 'fail') apiError(ctx, 500, 'Simulated delete failure', 'unoperated');
        if (b === 'notFound') apiError(ctx, 404, `File ${req.id} not found`);
        this.state.deleteFile(req.id);

        return {};
      },
    };
  }

  private supergenImpl(): Record<string, any> {
    return {
      createPdf: (req: any, ctx: any) => {
        if (this.state.getGrpc().supergen === 'fail') apiError(ctx, 500, 'Supergen is unavailable', 'unoperated');
        const rows = JSON.stringify(req).match(/"value":"[^"]*"/g) ?? [];

        return { file: stubPdfBase64(`APPLICATION ${rows.length} rows`) };
      },
    };
  }

  private userImpl(): Record<string, any> {
    return {
      hasDocuments: (req: any, ctx: any) => {
        const b = this.state.getGrpc();
        const types: string[] = (req.filters ?? []).flatMap((f: any) => (f.oneOf ?? []).map((o: any) => o.documentType));
        const isTaxpayer = types.includes('taxpayer-card');
        const isIdentity = types.some((t) => identityTypes.has(t));
        const value = isTaxpayer ? b.userTaxpayerCard : isIdentity ? b.userIdentityDocs : 'true';
        if (value === 'fail') apiError(ctx, 500, 'User service is unavailable', 'unoperated');
        const hasDocuments = value === 'true';

        return { hasDocuments, missingDocuments: hasDocuments ? [] : types };
      },
    };
  }
}
