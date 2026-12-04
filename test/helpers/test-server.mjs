import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT_URL = new URL('../..', import.meta.url);

// WHATWG Fetch Standard "bad ports" rejected by Node's undici fetch().
export const FETCH_BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
]);

export const TEST_SERVER_DEFAULT_ENV = Object.freeze({
  CATALOG_SYNC_ON_START: 'false',
  CATALOG_WARM_ON_START: 'false',
  CARD_IMAGE_CACHE_ON_START: 'false',
  PRICE_ARCHIVE_ENABLED: 'false',
});

export async function closeHttpServer(httpServer) {
  if (!httpServer?.listening) return;
  httpServer.closeAllConnections?.();
  await new Promise((resolve, reject) => {
    httpServer.close(error => (error ? reject(error) : resolve()));
  });
}

export async function listenOnUsablePort(httpServer, host = '127.0.0.1') {
  for (let attempt = 0; attempt < 50; attempt++) {
    await new Promise((resolve, reject) => {
      const onError = error => reject(error);
      httpServer.once('error', onError);
      httpServer.listen(0, host, () => {
        httpServer.off('error', onError);
        resolve();
      });
    });
    const { port } = httpServer.address();
    if (!FETCH_BAD_PORTS.has(port)) return port;
    await closeHttpServer(httpServer);
  }
  throw new Error('Failed to bind a fetch-usable ephemeral port after 50 attempts');
}

export async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    child.once('exit', resolve);
    child.kill();
  });
}

/**
 * Spawns `server.mjs` with `PORT=0` (atomic OS port binding, no freePort TOCTOU race)
 * and retries if the OS happens to assign a Fetch bad port.
 */
export async function spawnTestServer({
  env = {},
  preload = null,
  timeoutMs = 15000,
  label = 'server',
  cwd = ROOT_URL,
} = {}) {
  const args = preload
    ? ['--import', preload.startsWith('file://') ? preload : pathToFileURL(preload).href, 'server.mjs']
    : ['server.mjs'];

  for (let attempt = 0; attempt < 15; attempt++) {
    const childEnv = { ...process.env, ...TEST_SERVER_DEFAULT_ENV, ...env, PORT: '0' };
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete childEnv[key];
    }

    const child = spawn(process.execPath, args, {
      cwd,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let port;
    try {
      port = await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${label} start timeout (${timeoutMs}ms)\nstdout: ${stdout}\nstderr: ${stderr}`)),
          timeoutMs,
        );
        const cleanup = () => {
          clearTimeout(timer);
          child.off('error', onError);
          child.off('exit', onExit);
          child.stdout.off('data', onStdout);
          child.stderr.off('data', onStderr);
        };
        const onError = error => {
          cleanup();
          reject(error);
        };
        const onExit = (code, signal) => {
          cleanup();
          reject(new Error(`${label} exited (${code ?? signal})\nstdout: ${stdout}\nstderr: ${stderr}`));
        };
        const onStderr = chunk => {
          stderr += String(chunk);
        };
        const onStdout = chunk => {
          stdout += String(chunk);
          const match = stdout.match(/CardScope is running at http:\/\/localhost:(\d+)/);
          if (match) {
            cleanup();
            resolve(Number(match[1]));
          }
        };
        child.once('error', onError);
        child.once('exit', onExit);
        child.stdout.on('data', onStdout);
        child.stderr.on('data', onStderr);
      });
    } catch (error) {
      await stopChildProcess(child);
      throw error;
    }

    if (!FETCH_BAD_PORTS.has(port)) {
      return {
        child,
        port,
        baseUrl: `http://127.0.0.1:${port}`,
        stop: () => stopChildProcess(child),
      };
    }

    await stopChildProcess(child);
  }

  throw new Error(`${label} failed to bind a fetch-usable port after 15 attempts`);
}

/**
 * Dynamically imports `server.mjs` in-process with `PORT=0` and retries if the OS
 * assigns a Fetch bad port. Caller must invoke `stop()` in a `finally` block to
 * close the server and restore `process.env`.
 */
export async function importTestServer(tag, { env = {} } = {}) {
  const keys = [...new Set(['PORT', ...Object.keys(TEST_SERVER_DEFAULT_ENV), ...Object.keys(env)])];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const restoreEnv = () => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };

  let app = null;
  try {
    for (let attempt = 0; attempt < 15; attempt++) {
      Object.assign(process.env, TEST_SERVER_DEFAULT_ENV, { PORT: '0' });
      for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }

      const mod = await import(`../../server.mjs?${tag}-${attempt}`);
      app = mod.server;
      if (!app.listening) {
        await new Promise((resolve, reject) => {
          const onError = error => reject(error);
          app.once('error', onError);
          app.once('listening', () => {
            app.off('error', onError);
            resolve();
          });
        });
      }

      const { port } = app.address();
      if (!FETCH_BAD_PORTS.has(port)) {
        return {
          mod,
          server: app,
          port,
          baseUrl: `http://127.0.0.1:${port}`,
          stop: async () => {
            restoreEnv();
            await closeHttpServer(app);
          },
        };
      }

      await closeHttpServer(app);
      app = null;
    }
    throw new Error(`importTestServer(${tag}) failed to bind a fetch-usable port after 15 attempts`);
  } catch (error) {
    restoreEnv();
    await closeHttpServer(app);
    throw error;
  }
}
