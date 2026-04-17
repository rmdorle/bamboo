/**
 * Bootstrap an admin account. Run with:
 *   pnpm tsx src/scripts/createAdmin.ts <email> <name> <role> <password>
 *
 * There is deliberately no HTTP route that creates admins — bootstrap
 * happens at the server by an operator with DB credentials.
 */
import { createAdmin } from "../services/adminAuth.service.js";

async function main() {
  const [email, name, role, password] = process.argv.slice(2);
  if (!email || !name || !role || !password) {
    console.error(
      "Usage: pnpm tsx src/scripts/createAdmin.ts <email> <name> <role:super_admin|reviewer> <password>",
    );
    process.exit(1);
  }
  if (role !== "super_admin" && role !== "reviewer") {
    console.error("Role must be super_admin or reviewer");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters");
    process.exit(1);
  }
  const admin = await createAdmin({ email, name, role, password });
  console.log(`Created admin ${admin.email} (${admin.role}) id=${admin.id}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
