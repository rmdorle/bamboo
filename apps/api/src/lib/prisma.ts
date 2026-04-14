import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query", "warn", "error"] : ["warn", "error"],
  }).$extends({
    query: {
      auditLog: {
        update() {
          throw new Error("AuditLog is insert-only. Updates are not permitted.");
        },
        updateMany() {
          throw new Error("AuditLog is insert-only. Updates are not permitted.");
        },
        delete() {
          throw new Error("AuditLog is insert-only. Deletes are not permitted.");
        },
        deleteMany() {
          throw new Error("AuditLog is insert-only. Deletes are not permitted.");
        },
      },
    },
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma as unknown as PrismaClient;
}
