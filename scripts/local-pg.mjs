import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(rootDir, ".pgdata");
const envPath = path.join(rootDir, ".env");

function readDotEnv(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim();
    vars[key] = val;
  }
  return vars;
}

const fileEnv = readDotEnv(envPath);
const user = process.env.POSTGRES_USER ?? fileEnv.POSTGRES_USER ?? "inventar";
const password =
  process.env.POSTGRES_PASSWORD ?? fileEnv.POSTGRES_PASSWORD ?? "inventar_dev_password";
const dbName = process.env.POSTGRES_DB ?? fileEnv.POSTGRES_DB ?? "inventar";
const port = Number(process.env.POSTGRES_PORT ?? fileEnv.POSTGRES_PORT ?? "5432");

const isInitialized = fs.existsSync(path.join(dataDir, "PG_VERSION"));

const pgServer = new EmbeddedPostgres({
  databaseDir: dataDir,
  user,
  password,
  port,
  persistent: true,
  initdbFlags: ["-E", "UTF8", "--no-locale"],
});

if (!isInitialized) {
  console.log(`Inicializuji lokální PostgreSQL 16 v ${dataDir} (UTF8)...`);
  await pgServer.initialise();
}

await pgServer.start();

if (!isInitialized) {
  await pgServer.createDatabase(dbName);
  console.log(`Vytvořena databáze "${dbName}" na portu ${port}.`);
} else {
  console.log(`Lokální PostgreSQL 16 běží na portu ${port} (databáze "${dbName}").`);
}

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\nUkončuji lokální PostgreSQL 16 (${signal})...`);
  try {
    await pgServer.stop();
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// Keep process alive until terminated.
setInterval(() => {}, 60_000);
