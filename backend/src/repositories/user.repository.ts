import { eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { users, type User } from "../db/schema.ts";

export class UserRepository {
  constructor(private readonly db: Database) {}

  async findById(id: string): Promise<User | undefined> {
    return (await this.db.select().from(users).where(eq(users.id, id)))[0];
  }

  /** First sign-in creates the account. Later ones refresh the email but keep a name the user edited. */
  async upsertFromGoogle(profile: { googleId: string; email: string; name: string }): Promise<User> {
    const [user] = await this.db
      .insert(users)
      .values(profile)
      .onConflictDoUpdate({ target: users.googleId, set: { email: profile.email } })
      .returning();
    return user!;
  }

  async updateName(id: string, name: string): Promise<User | undefined> {
    return (await this.db.update(users).set({ name }).where(eq(users.id, id)).returning())[0];
  }

  async revokeSessions(id: string): Promise<void> {
    await this.db.update(users).set({ tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, id));
  }

  async setStatus(id: string, status: User["status"]): Promise<User | undefined> {
    return (await this.db.update(users).set({ status }).where(eq(users.id, id)).returning())[0];
  }

  /** An email address can belong to more than one Google account, so this returns all of them. */
  async setRoleByEmail(email: string, role: User["role"]): Promise<User[]> {
    return this.db.update(users).set({ role }).where(eq(users.email, email.toLowerCase())).returning();
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(users).where(eq(users.id, id));
  }
}
