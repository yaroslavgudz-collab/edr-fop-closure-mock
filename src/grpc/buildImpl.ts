import { ServerError, Status } from 'nice-grpc';

type Definition = { methods: Record<string, unknown>; fullName?: string };

/**
 * `nice-grpc` прив'язує **кожен** метод визначення, тож незакриті методи треба чимось
 * заповнити. Кидаємо `UNIMPLEMENTED`: якщо бекенд колись покличе щось, чого ми не мокали,
 * це буде видно одразу, а не проявиться дивною помилкою.
 */
export function buildImpl<T extends Definition>(
  definition: T,
  implemented: Record<string, unknown>,
): Record<string, unknown> {
  const impl: Record<string, unknown> = {};

  for (const method of Object.keys(definition.methods)) {
    impl[method] =
      implemented[method] ??
      (() => {
        throw new ServerError(
          Status.UNIMPLEMENTED,
          `${definition.fullName ?? 'service'}.${method} is not mocked`,
        );
      });
  }

  return impl;
}
