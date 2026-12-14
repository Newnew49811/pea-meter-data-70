import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: process.env.GITHUB_PAGES === "true" ? "/pea-meter-data-70/" : "/",
  plugins: [react()],
  server: {
    port: 5175,
  },
});
