/**
 * Runs the real service for the browser journeys (V-06 on the real service): one service
 * per test, on its own user data folder and its own port, serving the built client at
 * `/app/`. All data is SYNTHETIC, written by the synthetic trip generator.
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
/** Set by the global setup: a scratch folder holding the trips and the prepared user data. */
export const WORK_ENV = 'EMBARJO_E2E_WORK';
/** The first of the ports the journeys' services take: one per parallel worker. */
export const FIRST_PORT = 8760;

const BIN = join(REPO, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin');
const exe = (name: string) => join(BIN, process.platform === 'win32' ? `${name}.exe` : name);

export function workFolder(): string {
  const work = process.env[WORK_ENV];
  if (!work) throw new Error(`${WORK_ENV} is not set: run with playwright.service.config.ts`);
  return work;
}

/** The folder the trip picker starts from; the demo trips are in `demo-trips/` under it. */
export const dataRoot = () => join(workFolder(), 'data');
/** A user data folder in which the three demo trips are already imported. */
export const demoUserData = () => join(workFolder(), 'user-demo');

export interface Service {
  origin: string;
  port: number;
  userData: string;
  /** Stop the service and wait until it has gone. */
  stop(): Promise<void>;
  /** What the service wrote to its console (it logs to files in the user data folder). */
  output(): string;
}

export async function startService(userData: string, port: number): Promise<Service> {
  mkdirSync(userData, { recursive: true });
  const origin = `http://127.0.0.1:${port}`;
  let text = '';
  const child: ChildProcess = spawn(exe('embarjo-service'), [], {
    cwd: REPO,
    env: {
      ...process.env,
      EMBARJO_USER_DATA: userData,
      EMBARJO_DATA_ROOTS: dataRoot(),
      EMBARJO_PORT: String(port),
      EMBARJO_CLIENT_DIR: join(REPO, 'client', 'dist'),
      EMBARJO_VERIFICATION: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (d: Buffer) => (text += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (text += d.toString()));
  const gone = new Promise<void>((done) => child.once('exit', () => done()));
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    await gone;
    clearTimeout(timer);
  };
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(`the service stopped at start-up:\n${text}`);
    try {
      if ((await fetch(`${origin}/`)).ok)
        return { origin, port, userData, stop, output: () => text };
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  await stop();
  throw new Error(`the service did not start on ${origin}:\n${text}`);
}

/** Run a process of the contract and, for a job, wait until it ends; returns the last body. */
export async function execute(
  origin: string,
  process_: string,
  inputs: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${origin}/processes/${process_}/execution`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ inputs }),
  });
  let body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${process_}: ${res.status} ${JSON.stringify(body)}`);
  while (body.jobID && ['accepted', 'queued', 'running'].includes(String(body.status))) {
    await new Promise((r) => setTimeout(r, 250));
    body = (await (await fetch(`${origin}/jobs/${String(body.jobID)}`)).json()) as Record<
      string,
      unknown
    >;
  }
  return body;
}

/** A fresh copy of a user data folder (the service that wrote it must have stopped). */
export function copyUserData(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

export interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** The scientist's command line (`embarjo-model`), pointed at one service (V-11). */
export function modelCli(service: Service, args: string[]): CliResult {
  try {
    const stdout = execFileSync(exe('embarjo-model'), ['--service', service.origin, ...args], {
      cwd: REPO,
      env: { ...process.env, EMBARJO_USER_DATA: service.userData },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    });
    return { status: 0, stdout, stderr: '' };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { status: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

/**
 * Write the SYNTHETIC climatology file that has depth levels (the verification
 * environment's, `tools/pyodide/synthetic_netcdf.py --depth`) and return its path.
 */
export function syntheticDepthClimatology(folder: string): string {
  const out = join(folder, 'synthetic-depth-climatology.nc');
  execFileSync(
    exe('python'),
    [join(REPO, 'tools', 'pyodide', 'synthetic_netcdf.py'), '--depth', out],
    { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 },
  );
  return out;
}

/** The service's and the build worker's log files, for a failing test's report. */
export function serviceLog(userData: string): string {
  return ['service.log', 'build-worker.log']
    .map((name) => join(userData, 'logs', name))
    .filter((log) => existsSync(log))
    .map((log) => `== ${log}\n${readFileSync(log, 'utf8')}`)
    .join('\n');
}

/** The fixed origin of an installed app: the launcher never uses another port (NFR-10). */
export const INSTALLED_ORIGIN = 'http://127.0.0.1:8743';

/**
 * An app folder as the portable build lays it out, enough for the launcher: the built
 * client, the reference data, the example models and a settings file naming the user data
 * folder.
 */
export function makeAppFolder(folder: string, userData: string): void {
  cpSync(join(REPO, 'client', 'dist'), join(folder, 'client-dist'), { recursive: true });
  for (const part of [join('contracts', 'reference'), join('helper', 'examples', 'models')])
    cpSync(join(REPO, part), join(folder, part), { recursive: true });
  writeFileSync(
    join(folder, 'embarjo-settings.toml'),
    `user_data = ${JSON.stringify(userData)}\ndata_roots = [${JSON.stringify(dataRoot())}]\n`,
  );
}

/** Run the launcher for an app folder, without opening a browser (V-11). */
export function launch(appFolder: string, args: string[] = []): CliResult {
  const python = join(BIN, process.platform === 'win32' ? 'python.exe' : 'python');
  const run = spawnSync(python, ['-m', 'embarjo_launcher', '--no-browser', ...args], {
    cwd: REPO,
    env: { ...process.env, EMBARJO_APP_FOLDER: appFolder },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  });
  return { status: run.status ?? 1, stdout: run.stdout ?? '', stderr: run.stderr ?? '' };
}

async function listening(origin: string): Promise<boolean> {
  try {
    await fetch(`${origin}/`);
    return true;
  } catch {
    return false;
  }
}

/** Stop the service a launcher started, as closing the app does, and wait for the port. */
export async function stopLaunched(userData: string): Promise<void> {
  const file = join(userData, 'service.pid');
  if (!existsSync(file)) return;
  const pid = Number(readFileSync(file, 'utf8').trim());
  try {
    if (process.platform === 'win32')
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(pid, 'SIGTERM');
  } catch {
    // already gone
  }
  for (let i = 0; i < 150 && (await listening(INSTALLED_ORIGIN)); i++)
    await new Promise((r) => setTimeout(r, 100));
}
