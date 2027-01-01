export interface GridstoneServerOptions {
  readonly host: string;
  readonly port: number;
  readonly gridstoneHome: string;
  readonly seedDemo?: boolean;
  readonly stealthMode?: boolean;
}

export interface GridstoneServerInstance {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly token: string;
  close(): Promise<void>;
}

interface ServerModuleShape {
  createGridstoneServer?: (
    options: GridstoneServerOptions,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  SERVER_PACKAGE_VERSION?: string;
}

/**
 * Clean runtime adapter that dynamically imports `@gridstone/server` so
 * `@gridstone/cli` compiles cleanly in parallel with Track 2A and automatically
 * connects once `createGridstoneServer` is merged.
 */
export async function startServerFromCli(
  options: GridstoneServerOptions,
): Promise<GridstoneServerInstance> {
  const mod = (await import('@gridstone/server')) as ServerModuleShape;
  if (typeof mod.createGridstoneServer !== 'function') {
    throw new Error(
      '@gridstone/server does not export createGridstoneServer() yet. Build or merge Track 2A to start the HTTP/WS daemon.',
    );
  }

  const raw = await mod.createGridstoneServer(options);
  const host = typeof raw.host === 'string' && raw.host ? raw.host : options.host;
  const port = typeof raw.port === 'number' && raw.port > 0 ? raw.port : options.port;
  const url = typeof raw.url === 'string' && raw.url ? raw.url : `http://${host}:${port}`;
  const token =
    typeof raw.token === 'string'
      ? raw.token
      : typeof raw.localToken === 'string'
        ? raw.localToken
        : '';

  const closeFn = raw.close;
  const close = async (): Promise<void> => {
    if (typeof closeFn === 'function') {
      await (closeFn as () => Promise<void> | void).call(raw);
    }
  };

  return { host, port, url, token, close };
}
