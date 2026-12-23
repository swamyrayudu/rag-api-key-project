// Copies DATABASE_URL from .env to the Vercel project, then redeploys the live site.
// Run it with "npm run vercel:database", for example after changing the database password.
// The address is never printed.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import postgres from "postgres";

const PROJECT = "askbase-ai";
const SCOPE = "swamyrayudus-projects";
const SITE = "https://askbase-ai-nine.vercel.app";

function stop(message) {
  console.error(`\nSTOPPED: ${message}`);
  process.exit(1);
}

/** Runs a Vercel command. "input" is sent privately instead of appearing in the command itself. */
function vercel(args, input) {
  const result = spawnSync(`vercel ${args}`, {
    shell: true,
    input,
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  });
  return result.status === 0;
}

const url = process.env.DATABASE_URL?.trim();
if (!url || !URL.canParse(url)) stop("DATABASE_URL in .env is missing or is not a valid address.");
if (/^db\..+\.supabase\.co$/.test(new URL(url).hostname)) {
  stop('DATABASE_URL in .env is the "Direct connection", which Vercel cannot reach. Use "Transaction pooler".');
}

console.log("1/4 Testing the address from .env");
const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15 });
try {
  await sql`select 1`;
} catch (err) {
  stop(`the database did not accept it (${err.code ?? err.name}). Nothing was changed in Vercel.`);
} finally {
  await sql.end({ timeout: 2 });
}

console.log("2/4 Connecting to the Vercel project");
if (!existsSync(".vercel/project.json") && !vercel(`link --yes --project ${PROJECT} --scope ${SCOPE}`)) {
  stop('could not open the project. Run "vercel login" and try again.');
}

console.log("3/4 Replacing DATABASE_URL in Vercel");
vercel("env rm DATABASE_URL --yes"); // fails harmlessly if it was already deleted
for (const environment of ["production", "preview"]) {
  if (!vercel(`env add DATABASE_URL ${environment} --sensitive`, url)) {
    stop(`could not save DATABASE_URL for ${environment}. Run this command again.`);
  }
}

console.log("4/4 Redeploying the live site (about a minute)");
if (!vercel(`redeploy ${SITE} --scope ${SCOPE}`)) {
  stop("the setting is saved, but the redeploy failed. Redeploy from the Vercel website.");
}
console.log(`\nDONE. Try signing in at ${SITE}/login`);
