import { parseEnv } from "../config/env.ts";
import { createDatabase } from "../db/client.ts";
import { UserRepository } from "../repositories/user.repository.ts";

// Makes someone an administrator, or takes that away with --remove. There is no way to do this on the website.
const args = process.argv.slice(2);
const email = args.find((a) => !a.startsWith("--"));
if (!email) {
  console.error("Usage: npm run admin:grant -- you@example.com   (add --remove to take it away)");
  process.exit(1);
}
const role = args.includes("--remove") ? "user" : "admin";
const { db, close } = createDatabase(parseEnv(process.env).DATABASE_URL, 1);
try {
  const changed = await new UserRepository(db).setRoleByEmail(email, role);
  if (changed.length === 0) {
    console.error(`No account with the address ${email}. Sign in on the website once, then try again.`);
    process.exitCode = 1;
  } else {
    console.log(`${email} is now ${role === "admin" ? "an administrator" : "a normal user"}.`);
  }
} finally {
  await close();
}
