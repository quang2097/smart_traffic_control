import type { RequestHandler } from "express";

// Reserve the route's full decoded-body allowance before Express buffers it.
// Keeping this shared prevents model and simulation uploads bypassing each other.
export class UploadBudget {
  private active = new Map<string, number>();
  private bytes = 0;
  constructor(
    private maxBytes = 256 * 1024 * 1024,
    private maxRequests = 2,
  ) {}

  admit(
    bytes: number,
    owner: (locals: Record<string, any>) => string,
  ): RequestHandler {
    return (req, res, next) => {
      if (
        req.headers["content-encoding"] &&
        req.headers["content-encoding"] !== "identity"
      ) {
        res.status(415).json({ message: "Gửi JSON không nén." });
        return;
      }
      const length = Number(req.headers["content-length"]);
      if (Number.isFinite(length) && length > bytes) {
        res.status(413).json({ message: "Tệp vượt quá giới hạn." });
        return;
      }
      const key = owner(res.locals);
      if (
        this.active.has(key) ||
        this.active.size >= this.maxRequests ||
        this.bytes + bytes > this.maxBytes
      ) {
        res
          .set("Retry-After", "5")
          .status(429)
          .json({ message: "Đang xử lý tệp khác. Vui lòng thử lại sau." });
        return;
      }
      this.active.set(key, bytes);
      this.bytes += bytes;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        this.active.delete(key);
        this.bytes -= bytes;
      };
      res.locals.releaseUpload = release;
      res.once("finish", release);
      res.once("close", () => {
        if (!res.locals.uploadProcessing) release();
      });
      next();
    };
  }
}
export const uploadBudget = new UploadBudget();
