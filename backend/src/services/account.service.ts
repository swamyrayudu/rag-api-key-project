import type { DocumentRepository } from "../repositories/document.repository.ts";
import type { UserRepository } from "../repositories/user.repository.ts";
import { badRequest } from "../utils/errors.ts";
import type { PublicUser } from "./auth.service.ts";
import type { BillingService } from "./billing.service.ts";
import type { FileStorage } from "./storage.service.ts";

export class AccountService {
  constructor(
    private readonly users: UserRepository,
    private readonly documents: DocumentRepository,
    private readonly storage: FileStorage,
    private readonly billing: BillingService,
  ) {}

  /** Removes the user's files, then the user. The database cascades to everything else. */
  async deleteAccount(user: PublicUser, confirmEmail: string) {
    if (confirmEmail !== user.email) throw badRequest("Type your email address exactly to confirm.");
    await this.billing.endAll(user.id); // first, or Razorpay would keep charging someone who has no account
    await this.storage.remove((await this.documents.list(user.id)).map((d) => d.storagePath));
    await this.users.delete(user.id);
  }
}
