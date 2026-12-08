export class RequestError extends Error {
  public readonly detail?: string;

  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    options?: { detail?: string; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "RequestError";
    this.detail = options?.detail;
  }
}
