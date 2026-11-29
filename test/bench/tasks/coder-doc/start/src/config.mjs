// The settings and their defaults. A setting given on the command line wins over its default.
export const DEFAULTS = Object.freeze({ port: 7433, host: '127.0.0.1', retries: 3, timeoutSeconds: 30, logLevel: 'info' });

export function settings(given = {}) {
  return { ...DEFAULTS, ...given };
}
