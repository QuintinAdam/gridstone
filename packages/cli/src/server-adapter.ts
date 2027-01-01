import { createGridstoneServer } from '@gridstone/server';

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

/**
 * Starts the Hono/WS `@gridstone/server` daemon from the CLI using the typed
 * `createGridstoneServer()` contract.
 */
export async function startServerFromCli(
  options: GridstoneServerOptions,
): Promise<GridstoneServerInstance> {
  const instance = createGridstoneServer({
    host: options.host,
    port: options.port,
    homeDir: options.gridstoneHome,
    seedDemo: options.seedDemo ?? false,
    manageLockFile: false,
  });

  if (options.stealthMode) {
    instance.orchestrator.updateSettings({ stealthMode: true });
  }

  const started = await instance.start();
  return {
    host: started.host,
    port: started.port,
    url: started.url,
    token: started.localToken,
    close: async () => {
      await instance.stop();
    },
  };
}
