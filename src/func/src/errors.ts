export class IntegrationError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "IntegrationError";
    this.status = status;
  }
}
