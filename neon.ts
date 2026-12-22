import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  auth: false,
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // `dev` is the long-lived development branch, so it never expires.
      if (branch.name === "dev") return {};
      // Other new branches (features, experiments) are temporary: auto-expire.
      // Run `neon checkout <name> --create` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
