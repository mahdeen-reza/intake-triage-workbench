/** An admin action the server refuses on purpose, with a message written for the person who tried it. */
export class AdminError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AdminError';
  }
}
