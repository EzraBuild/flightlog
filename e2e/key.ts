/** The key of the test servers (see e2e/server.ts). Only for made-up sessions. */
export const E2E_KEY = 'e2e-only-key-for-made-up-sessions';

/** Give a browser the key, as opening the link from the terminal does. */
export const keyCookie = { name: 'flightreel', value: E2E_KEY, domain: '127.0.0.1', path: '/' };
