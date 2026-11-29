// A UserError is a refusal the caller can fix: bad input, a rule of the qr script, or a missing system.
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}
