import { ErrorRequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: err.issues.map((e) => e.message).join(", "),
      code: 400,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      const target = (err.meta?.target as string[])?.join(", ") ?? "field";
      res.status(409).json({
        error: `A record with that ${target} already exists`,
        code: 409,
      });
      return;
    }
    if (err.code === "P2025") {
      res.status(404).json({
        error: "Record not found",
        code: 404,
      });
      return;
    }
  }

  console.error("Unhandled error:", err);

  res.status(500).json({
    error: process.env.NODE_ENV === "production" ? "Internal server error" : err.message ?? "Internal server error",
    code: 500,
  });
};
