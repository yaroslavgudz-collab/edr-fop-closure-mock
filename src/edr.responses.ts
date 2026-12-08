import { EdrMethod, ScenarioPlan } from './types';

/**
 * Тіло корисного навантаження (`payload.response`) для кожного сценарію.
 * Формати — `src/providers/edr/types.ts` бекенду (Confluence «Інтеграції з ЄДР»).
 */

type Ctx = { nextRfId: () => number; nextOpId: () => number; nextCode: () => number };

/** Тексти помилок `check-subject-auto-stop` з Confluence «Коди процесингу» / «Інтеграції з ЄДР». */
const checkErrors: Record<string, string> = {
  e10000: 'Не знайдений суб\'єкт за вказаними параметрами',
  e10001: 'Знайдено 2 суб\'єктів, які задовольняють результатам пошуку',
  e10002: 'Суб\'єкти не знаходяться у стані «Зареєстровано»',
  e10003: 'В реєстрі наявні незавершені дії щодо суб\'єкта',
  e10004: 'Не повинно бути незавершеної передачі реєстраційної справи до іншого ОДР',
  e10005: 'Наявні активні заборони проведення реєстраційних дій для суб\'єкта',
  e10006: 'Виконання операції заборонено для даного суб\'єкта',
};

const regMessage = (code: number, reason: string) => ({ id: null, code, reason, level: 'error', causeBy: null });

/** Мінімальний валідний PDF (base64) — виписка ЄДР. */
export const stubPdfBase64 = (title: string): string => {
  const text = title.replace(/[()\\]/g, '');
  const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${text.length + 40}>>stream
BT /F1 10 Tf 10 50 Td (${text}) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

  return Buffer.from(pdf, "latin1").toString("base64");
};

export type BuiltResponse =
  | { kind: 'response'; response: unknown }
  | { kind: 'noResponse' }
  | { kind: 'error'; httpCode: number; message: string }
  | { kind: 'timeout' };

export const buildEdrResponse = (method: EdrMethod, plan: ScenarioPlan, request: any, ctx: Ctx): BuiltResponse => {
  const { scenario, data = {} } = plan;

  if (scenario === 'timeout') return { kind: 'timeout' };
  if (scenario === 'busError') return { kind: 'error', httpCode: 503, message: `Simulated bus error for ${method}` };
  if (scenario === 'noResponse') return { kind: 'noResponse' };

  switch (method) {
    case 'searchSubjects': {
      const code = request?.code ?? '0000000000';
      const subject = (state: number, stateText: string, id: number) => ({
        id,
        state,
        state_text: stateText,
        code,
        name: 'ФІЗИЧНА ОСОБА-ПІДПРИЄМЕЦЬ ТЕСТОВИЙ ТЕСТ ТЕСТОВИЧ',
        url: `https://usr.minjust.gov.ua/subject/${id}`,
      });
      if (scenario === 'ok') return { kind: 'response', response: { SubjectList: [subject(1, 'зареєстровано', 1001)], ...data } };
      if (scenario === 'closed')
        return { kind: 'response', response: { SubjectList: [subject(2, 'припинено', 1002)], ...data } };
      if (scenario === 'mixed')
        return {
          kind: 'response',
          response: { SubjectList: [subject(2, 'припинено', 1003), subject(1, 'зареєстровано', 1004)], ...data },
        };
      if (scenario === 'notFound')
        return { kind: 'response', response: { errors: { code: 404, message: 'Not found' }, ...data } };
      if (scenario === 'registryError')
        return { kind: 'response', response: { errors: { code: 500, message: 'Internal registry error', inner_code: 1 }, ...data } };
      if (scenario === 'invalid') return { kind: 'response', response: { SubjectList: 'not-an-array' } };
      break;
    }

    case 'checkSubjectAutoStop': {
      if (scenario === 'ok') return { kind: 'response', response: { errors: null, rfId: ctx.nextRfId(), ...data } };
      if (scenario in checkErrors) {
        const code = Number(scenario.slice(1));

        return { kind: 'response', response: { errors: [regMessage(code, checkErrors[scenario])], rfId: null, ...data } };
      }
      if (scenario === 'eUnknown')
        return { kind: 'response', response: { errors: [regMessage(99999, 'Невідома помилка')], rfId: null, ...data } };
      if (scenario === 'eUnknownThen10003')
        return {
          kind: 'response',
          response: { errors: [regMessage(99999, 'Невідома помилка'), regMessage(10003, checkErrors.e10003)], rfId: null, ...data },
        };
      if (scenario === 'errorsEmpty') return { kind: 'response', response: { errors: [], rfId: null, ...data } };
      if (scenario === 'empty') return { kind: 'response', response: { ...data } };
      if (scenario === 'invalid') return { kind: 'response', response: { rfId: 'abc' } };
      break;
    }

    case 'registerAutoStop': {
      if (scenario === 'ok')
        return {
          kind: 'response',
          response: { OpId: ctx.nextOpId(), Code: ctx.nextCode(), InternalRfNum: '2000000000000123456', errors: null, ...data },
        };
      if (scenario === 'okNoCode')
        return { kind: 'response', response: { OpId: ctx.nextOpId(), Code: null, InternalRfNum: null, ...data } };
      if (scenario === 'errors')
        return {
          kind: 'response',
          response: {
            errors: [
              regMessage(20001, 'Перша причина (не має потрапити в пуш)'),
              regMessage(20002, (data.reason as string) ?? 'Наявні незавершені реєстраційні дії щодо суб\'єкта'),
            ],
            OpId: null,
          },
        };
      if (scenario === 'errorMessage')
        return { kind: 'response', response: { errorMessage: (data.errorMessage as string) ?? 'Invalid request: sign is broken' } };
      if (scenario === 'noOpId') return { kind: 'response', response: { OpId: null, Code: null, ...data } };
      if (scenario === 'invalid') return { kind: 'response', response: { OpId: 'abc' } };
      break;
    }

    case 'operationExtract': {
      if (scenario === 'ok')
        return { kind: 'response', response: { file: (data.file as string) ?? stubPdfBase64(`EDR extract code ${request?.code}`) } };
      if (scenario === 'empty') return { kind: 'response', response: { file: null } };
      if (scenario === 'invalid') return { kind: 'response', response: { file: 123 } };
      break;
    }
  }

  return { kind: 'error', httpCode: 500, message: `Unknown scenario ${scenario} for ${method}` };
};
