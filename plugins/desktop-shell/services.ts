/**
 * The local vault and broker supervised by the desktop app.
 *
 * No systemd, no user terminal: two child processes run on 127.0.0.1 only,
 * with Electron's own Node (the app's installer carries everything). State,
 * TLS, logs, pairing token and connection.json live under the OS app-data folder.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { initBrokerState } from "acrylmicrovmts/broker";

import { ensureLocalTls, type LocalTls } from "./local-tls.ts";

export interface IsolationStatus {
  readonly mode: "microvm" | "process";
  readonly reason?: string;
}

export interface ServicesOptions {
  readonly dataRoot: string;
  readonly mcpCommand: string;
  readonly isolation: IsolationStatus;
  readonly log?: (line: string) => void;
}

export interface RunningServices {
  readonly vaultUrl: string;
  readonly brokerUrl: string;
  readonly pairingToken: string;
  readonly tls: LocalTls;
  readonly isolation: IsolationStatus;
  readonly connectionFile: string;
}

export interface AppConfigFile {
  vaultPort?: number;
  brokerPort?: number;
  startAtLogin?: boolean;
}

export const configFile = (dataRoot: string): string => join(dataRoot, "config.json");
export const connectionFile = (dataRoot: string): string => join(dataRoot, "connection.json");
export const pairingTokenFile = (dataRoot: string): string => join(dataRoot, "pairing-token");
export const tlsDir = (dataRoot: string): string => join(dataRoot, "tls");
export const logsDir = (dataRoot: string): string => join(dataRoot, "logs");
export const homeDir = (dataRoot: string): string => join(dataRoot, "home");

export function readAppConfig(dataRoot: string): AppConfigFile {
  try {
    const parsed = JSON.parse(readFileSync(configFile(dataRoot), "utf8")) as AppConfigFile;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeAppConfig(dataRoot: string, config: AppConfigFile): void {
  mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  writeFileSync(configFile(dataRoot), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function cliPath(): string {
  const brokerUrl = import.meta.resolve("acrylmicrovmts/broker");
  const dist = dirname(dirname(fileURLToPath(brokerUrl)));
  return join(dist, "cli.js");
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

function randomFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error("no free loopback port"))));
    });
  });
}

async function choosePort(preferred: number | undefined, taken: Set<number>): Promise<number> {
  if (typeof preferred === "number" && Number.isInteger(preferred) && preferred > 0 && !taken.has(preferred) && (await portFree(preferred))) {
    return preferred;
  }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const port = await randomFreePort();
    if (!taken.has(port)) return port;
  }
  throw new Error("No free loopback port is available.");
}

function ensurePairingToken(dataRoot: string): string {
  mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  const file = pairingTokenFile(dataRoot);
  if (existsSync(file)) {
    const existing = readFileSync(file, "utf8").trim();
    if (existing.length >= 32) return existing;
  }
  const token = randomBytes(32).toString("base64url");
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
}

function writePolicy(brokerDir: string, vaultPort: number): void {
  mkdirSync(brokerDir, { recursive: true, mode: 0o700 });
  const file = join(brokerDir, "policy.json");
  let policy: { services: Array<Record<string, unknown>> } = { services: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { services?: Array<Record<string, unknown>> };
    if (Array.isArray(parsed.services)) policy = { services: parsed.services };
  } catch {
    // first run
  }
  const rule = {
    id: "vault-status",
    label: "Vault status read",
    hosts: ["127.0.0.1"],
    ports: [vaultPort],
    methods: ["GET"],
    pathPrefixes: ["/api/alive"],
    protocol: "https",
  };
  const index = policy.services.findIndex((service) => service.id === "vault-status");
  if (index >= 0) policy.services[index] = rule;
  else policy.services.push(rule);
  writeFileSync(file, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600 });
}

function waitFor(check: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = async () => {
      try {
        if (await check()) return resolve();
      } catch {
        // keep waiting
      }
      if (Date.now() - started > timeoutMs) return reject(new Error("the local service did not start in time"));
      setTimeout(() => void attempt(), 150);
    };
    void attempt();
  });
}

function vaultAlive(port: number, caPem: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = httpsGet(
      { host: "127.0.0.1", port, path: "/api/alive", ca: caPem, timeout: 800 },
      (response) => {
        response.resume();
        resolve(response.statusCode === 200);
      },
    );
    request.on("error", () => resolve(false));
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
  });
}

function brokerAlive(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const request = httpGet({ host: "127.0.0.1", port, path: "/health", timeout: 800 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on("error", () => resolve(false));
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
  });
}

export class LocalServices {
  private vault: ChildProcess | undefined;
  private broker: ChildProcess | undefined;
  private stopping = false;
  private logFds: number[] = [];
  private token = "";
  private tls!: LocalTls;
  private readonly options: ServicesOptions;

  constructor(options: ServicesOptions) {
    this.options = options;
  }

  private log(line: string): void {
    this.options.log?.(`services: ${line}`);
  }

  private openLog(name: string): number {
    mkdirSync(logsDir(this.options.dataRoot), { recursive: true, mode: 0o700 });
    const day = new Date().toISOString().slice(0, 10);
    const fd = openSync(join(logsDir(this.options.dataRoot), `${name}-${day}.log`), "a", 0o600);
    this.logFds.push(fd);
    return fd;
  }

  async start(): Promise<RunningServices> {
    const dataRoot = this.options.dataRoot;
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    const home = homeDir(dataRoot);
    const vaultDir = join(home, "vault");
    const brokerDir = join(home, "broker");
    mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
    mkdirSync(brokerDir, { recursive: true, mode: 0o700 });
    rmSync(connectionFile(dataRoot), { force: true });

    this.tls = ensureLocalTls(tlsDir(dataRoot));
    this.token = ensurePairingToken(dataRoot);
    const config = readAppConfig(dataRoot);
    const taken = new Set<number>();
    const vaultPort = await choosePort(config.vaultPort, taken);
    taken.add(vaultPort);
    const brokerPort = await choosePort(config.brokerPort, taken);
    writeAppConfig(dataRoot, { ...config, vaultPort, brokerPort });

    if (!existsSync(join(brokerDir, "keys.json"))) initBrokerState(brokerDir, {});
    writePolicy(brokerDir, vaultPort);

    const cli = cliPath();
    const vaultUrl = `https://127.0.0.1:${vaultPort}`;
    const brokerUrl = `http://127.0.0.1:${brokerPort}`;
    const mcpCommand = this.options.mcpCommand.replaceAll("{{brokerUrl}}", brokerUrl);
    const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };

    const vaultArgs = [
      cli,
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(vaultPort),
      "--home",
      home,
      "--no-registration",
      "--local-first-run",
      "--tls-cert",
      this.tls.certFile,
      "--tls-key",
      this.tls.keyFile,
      "--pairing-token-file",
      pairingTokenFile(dataRoot),
      "--isolation",
      this.options.isolation.mode,
      ...(this.options.isolation.reason ? ["--isolation-reason", this.options.isolation.reason] : []),
      "--mcp-command",
      mcpCommand,
      "--broker-url",
      brokerUrl,
      "--quiet",
    ];
    const brokerArgs = [
      cli,
      "broker",
      "serve",
      "--state",
      brokerDir,
      "--vault-data",
      vaultDir,
      "--host",
      "127.0.0.1",
      "--port",
      String(brokerPort),
    ];

    const startVault = (): void => {
      const logFd = this.openLog("vault");
      const child = spawn(process.execPath, vaultArgs, { env: nodeEnv, stdio: ["ignore", logFd, logFd] });
      this.vault = child;
      child.once("exit", (code, signal) => {
        this.log(`vault exited (${code ?? signal ?? "?"})`);
        if (this.stopping) return;
        setTimeout(() => {
          if (!this.stopping) startVault();
        }, 2500).unref();
      });
    };
    const startBroker = (): void => {
      const logFd = this.openLog("broker");
      const child = spawn(process.execPath, brokerArgs, {
        env: { ...nodeEnv, NODE_EXTRA_CA_CERTS: this.tls.caFile },
        stdio: ["ignore", logFd, logFd],
      });
      this.broker = child;
      child.once("exit", (code, signal) => {
        this.log(`broker exited (${code ?? signal ?? "?"})`);
        if (this.stopping) return;
        setTimeout(() => {
          if (!this.stopping) startBroker();
        }, 2500).unref();
      });
    };

    startVault();
    await waitFor(() => vaultAlive(vaultPort, this.tls.caPem));
    startBroker();
    await waitFor(() => brokerAlive(brokerPort));

    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    writeFileSync(
      connectionFile(dataRoot),
      `${JSON.stringify({ vaultUrl, brokerUrl, pairingToken: this.token }, null, 2)}\n`,
      { mode: 0o600 },
    );
    return {
      vaultUrl,
      brokerUrl,
      pairingToken: this.token,
      tls: this.tls,
      isolation: this.options.isolation,
      connectionFile: connectionFile(dataRoot),
    };
  }

  async stop(): Promise<void> {
    this.stopping = true;
    rmSync(connectionFile(this.options.dataRoot), { force: true });
    const children = [this.vault, this.broker].filter((child): child is ChildProcess => child !== undefined);
    for (const child of children) {
      try {
        child.kill("SIGTERM");
      } catch {
        // already gone
      }
    }
    await Promise.race([
      Promise.all(
        children.map(
          (child) =>
            new Promise<void>((resolve) => {
              if (child.exitCode !== null || child.signalCode !== null) return resolve();
              child.once("exit", () => resolve());
            }),
        ),
      ),
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // gone
        }
      }
    }
    for (const fd of this.logFds.splice(0)) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

/** Plain reason per OS while microVM isolation is not the active backend. */
export function fallbackIsolation(platform: NodeJS.Platform = process.platform, arch: string = process.arch): IsolationStatus {
  if (platform === "win32") {
    return {
      mode: "process",
      reason:
        "MicroVM isolation is off on Windows because ACRYL microVMs need Linux KVM or macOS Hypervisor.framework. Your vault works the same way as local services.",
    };
  }
  if (platform === "darwin" && arch !== "arm64") {
    return {
      mode: "process",
      reason: "MicroVM isolation is off on Intel Macs because ACRYL microVMs support Apple Silicon only. Your vault works the same way as local services.",
    };
  }
  return {
    mode: "process",
    reason: "Vault and broker are running as local services on 127.0.0.1.",
  };
}
