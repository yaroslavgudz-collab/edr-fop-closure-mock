# edr-fop-closure-mock

Мок для локального E2E `_private_amedia-fop-closure-be` (NestJS + RabbitMQ + nice-grpc), за патерном
`edrvv-mock`:

- ЄДР «Автоприпинення ФОП» на зовнішній шині (`TopicExternalTaxCabinet`, `direct`): відповідає на
  `ExternalCommunicator.receiveDirect` у `replyTo` з тим самим `correlationId`;
- gRPC-заглушки всіх платформних залежностей із `src/deps/index.ts` сервісу;
- слухач сповіщень `notify-with-pushes` (`TopicSendNotificationPushes`, власна черга
  `edr-fop-closure-mock.notify-with-pushes`, щоб не конкурувати з `edrvv-mock`).

HTTP — порт **3110** (`PORT` у `.env`).

## Запуск

```bash
npm install
npm run build && node dist/main     # або npm run start:dev
```

Потрібні RabbitMQ з `infra/docker-compose.yaml` і в `.env` сервісу:

```
GRPC_AUTH_SERVICE_ADDRESS=localhost:5811
GRPC_DIIA_SIGNATURE_SERVICE_ADDRESS=localhost:5812
GRPC_FILE_SERVICE_ADDRESS=localhost:5813
GRPC_SUPERGEN_SERVICE_ADDRESS=localhost:5814
GRPC_USER_SERVICE_ADDRESS=localhost:5815
```

## ЄДР

Routing key — `queue.diia.private-entrepreneur.<method>.req` (`ExternalEventBus.BuildRequestRoutingKey`).
Відповідь — `{ event, meta, payload: { uuid, response } }` або `payload.error` для помилки шини.

### `POST /control/edr/:method`

`method`: `searchSubjects`, `checkSubjectAutoStop`, `registerAutoStop`, `operationExtract`.

```json
{ "scenario": "errors", "times": 1, "rnokpp": "1234567890", "data": { "reason": "…" }, "delayMs": 0 }
```

- без `times` — стійкий сценарій, з `times` — на `times` наступних запитів, далі знову стійкий;
- `rnokpp` — лише для запитів цього РНОКПП. Для `register-auto-stop` і `operation-extract` РНОКПП
  визначається через виданий мок-ом `rfId` / `Code`, тож паралельні кейси не заважають один одному;
- `delayMs` — затримка відповіді методу (глобально).

| Метод | Сценарії (за замовчуванням `ok`) |
| --- | --- |
| `searchSubjects` | `ok` (state 1), `closed` (state 2), `mixed`, `notFound` (errors 404), `registryError` (errors 500) |
| `checkSubjectAutoStop` | `ok` (`rfId`), `e10000`…`e10006`, `eUnknown`, `eUnknownThen10003`, `errorsEmpty`, `empty` |
| `registerAutoStop` | `ok` (`OpId`, `Code`, `InternalRfNum`), `okNoCode`, `errors` (дві причини, `data.reason` — остання), `errorMessage`, `noOpId` |
| `operationExtract` | `ok` (PDF), `empty` (`file: null`) |
| усі | `busError` (`payload.error` 503), `timeout` (без відповіді), `invalid` (не проходить валідацію), `noResponse` (`payload` без `response`) |

## gRPC-заглушки

| Порт | Сервіс | Методи |
| --- | --- | --- |
| 5811 | `AuthService` | `verifyUserAuthStepSuccessfulV2`, `completeUserAuthStepsV2`, `hasAuthSchemaActiveMethod` |
| 5812 | `DiiaSignaturePrivate` | `hasDiiaIdIdentifierV2`, `hashFilesToSignV3`, `validateHashSignaturesV1` |
| 5813 | `File` | `uploadPrivateFile`, `getPresignedUrlV2`, `downloadFileV3`, `deleteStorageFile` (файли в пам'яті) |
| 5814 | `Supergen` | `createPdf` |
| 5815 | `UserService` | `hasDocuments` (taxpayer-card / документи особи) |

Помилки віддаються з трейлером `original-error`, як у сервісів на `diia-app`, тож бекенд бачить
`ApiError` з кодом (403 / 404 / 500…). Незамокані методи — `UNIMPLEMENTED`.

### `POST /control/grpc`

```json
{
  "authVerifyStep": "ok|fail", "authCompleteSteps": "ok|fail", "authNfcActive": "false|true|fail",
  "diiaIdExists": "true|false|forbidden|fail", "signHash": "ok|fail", "signValidate": "ok|fail",
  "fileUpload": "ok|fail", "filePresign": "ok|fail", "fileDownload": "ok|fail|notFound", "fileDelete": "ok|fail|notFound",
  "supergen": "ok|fail", "userTaxpayerCard": "true|false|fail", "userIdentityDocs": "true|false|fail",
  "delays": { "createPdf": 5000 }
}
```

## Решта HTTP

| Запит | Що |
| --- | --- |
| `GET /state` | сценарії, затримки, поведінка gRPC, лічильники |
| `POST /control/reset` | скинути сценарії й gRPC до успіху (журнали лишаються) |
| `POST /control/clear` | очистити журнали запитів, пушів і gRPC-викликів |
| `GET /requests?method=` | перехоплені запити до ЄДР (з `rnokpp` і сценарієм) |
| `GET /pushes` · `DELETE /pushes` | перехоплені `notify-with-pushes` |
| `GET /grpc-calls?method=` | журнал gRPC-викликів із результатом |
| `GET /files` · `GET /files/:id` | «завантажені» файли; `getPresignedUrlV2` веде на `/files/:id` |

E2E-кейси, що користуються моком, — `infra/fop-closure-e2e`, результати — `docs/e2e.md` сервісу.
