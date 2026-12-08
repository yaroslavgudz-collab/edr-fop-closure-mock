/**
 * Методи ЄДР «Автоприпинення ФОП», які викликає `_private_amedia-fop-closure-be`
 * (`src/configs/queue.types.ts` → `ExternalEvents`).
 */
export const EdrEvents = {
  searchSubjects: 'private-entrepreneur.search-subjects',
  checkSubjectAutoStop: 'private-entrepreneur.check-subject-auto-stop',
  registerAutoStop: 'private-entrepreneur.register-auto-stop',
  operationExtract: 'private-entrepreneur.operation-extract',
} as const;

export type EdrMethod = keyof typeof EdrEvents;

export const edrMethods = Object.keys(EdrEvents) as EdrMethod[];

/** `ExternalEventBus.BuildRequestRoutingKey`: `queue.diia.{event}.req`. */
export const routingKeyOf = (method: EdrMethod): string =>
  `queue.diia.${EdrEvents[method]}.req`;

/**
 * Сценарії відповіді на кожен метод. Спільні для всіх:
 * - `timeout` — не відповідати взагалі (бекенд впаде в тайм-аут `receiveDirect`);
 * - `busError` — `payload.error` (http_code 503), `receiveDirect` кине `ExternalCommunicatorError`;
 * - `invalid` — відповідь, що не проходить `validationRules` бекенду;
 * - `noResponse` — `payload` без `response` (бекенд отримає `undefined`).
 */
export const EdrScenarios = {
  searchSubjects: ['ok', 'closed', 'mixed', 'notFound', 'registryError', 'busError', 'timeout', 'invalid', 'noResponse'],
  checkSubjectAutoStop: [
    'ok', 'e10000', 'e10001', 'e10002', 'e10003', 'e10004', 'e10005', 'e10006',
    'eUnknown', 'eUnknownThen10003', 'errorsEmpty', 'empty', 'busError', 'timeout', 'invalid', 'noResponse',
  ],
  registerAutoStop: ['ok', 'okNoCode', 'errors', 'errorMessage', 'noOpId', 'busError', 'timeout', 'invalid', 'noResponse'],
  operationExtract: ['ok', 'empty', 'busError', 'timeout', 'invalid', 'noResponse'],
} as const satisfies Record<EdrMethod, readonly string[]>;

export type ScenarioPlan = {
  scenario: string;
  /** Довільні поля, що підмішуються у відповідь (наприклад `reason`, `rfId`, `OpId`). */
  data?: Record<string, unknown>;
};

export type CapturedEdrRequest = {
  method: EdrMethod;
  receivedAt: string;
  scenario: string;
  rnokpp?: string;
  correlationId?: string;
  request: unknown;
};

export type CapturedPush = {
  receivedAt: string;
  routingKey?: string;
  message: unknown;
};

/**
 * Поведінка gRPC-заглушок. Значення за замовчуванням — успіх.
 */
export type GrpcBehaviour = {
  /** AuthService.verifyUserAuthStepSuccessfulV2 */
  authVerifyStep: 'ok' | 'fail';
  /** AuthService.completeUserAuthStepsV2 */
  authCompleteSteps: 'ok' | 'fail';
  /** AuthService.hasAuthSchemaActiveMethod → `active` (чи вимагає схема NFC) */
  authNfcActive: 'false' | 'true' | 'fail';
  /** DiiaSignaturePrivate.hasDiiaIdIdentifierV2 */
  diiaIdExists: 'true' | 'false' | 'forbidden' | 'fail';
  /** DiiaSignaturePrivate.hashFilesToSignV3 */
  signHash: 'ok' | 'fail';
  /** DiiaSignaturePrivate.validateHashSignaturesV1 */
  signValidate: 'ok' | 'fail';
  /** File.uploadPrivateFile */
  fileUpload: 'ok' | 'fail';
  /** File.getPresignedUrlV2 */
  filePresign: 'ok' | 'fail';
  /** File.downloadFileV3 */
  fileDownload: 'ok' | 'fail' | 'notFound';
  /** File.deleteStorageFile */
  fileDelete: 'ok' | 'fail' | 'notFound';
  /** Supergen.createPdf */
  supergen: 'ok' | 'fail';
  /** UserService.hasDocuments для `taxpayer-card` */
  userTaxpayerCard: 'true' | 'false' | 'fail';
  /** UserService.hasDocuments для документів, що посвідчують особу */
  userIdentityDocs: 'true' | 'false' | 'fail';
  /** Затримка окремих gRPC-методів, мс: `{ "createPdf": 5000 }` */
  delays: Record<string, number>;
};

export const defaultGrpcBehaviour = (): GrpcBehaviour => ({
  authVerifyStep: 'ok',
  authCompleteSteps: 'ok',
  authNfcActive: 'false',
  diiaIdExists: 'true',
  signHash: 'ok',
  signValidate: 'ok',
  fileUpload: 'ok',
  filePresign: 'ok',
  fileDownload: 'ok',
  fileDelete: 'ok',
  supergen: 'ok',
  userTaxpayerCard: 'true',
  userIdentityDocs: 'true',
  delays: {},
});

export type CapturedGrpcCall = {
  at: string;
  service: string;
  method: string;
  outcome: string;
  request: unknown;
};

export type StoredFile = {
  id: string;
  fileName?: string;
  contentType?: string;
  size: number;
  content: Buffer;
  uploadedAt: string;
};
