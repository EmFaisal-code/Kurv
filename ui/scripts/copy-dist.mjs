import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const uiRoot = resolve(here, "..");
const distDir = resolve(uiRoot, "dist");
const cepDir = resolve(uiRoot, "..", "cep");

mkdirSync(distDir, { recursive: true });

for (const file of ["index.html", "app.js", "motion-lab.js", "rel-presets.js", "release.json"]) {
  copyFileSync(resolve(uiRoot, "src", file), resolve(distDir, file));
}

const csLite = resolve(cepDir, "lib", "csinterface-lite.js");
if (existsSync(csLite)) {
  copyFileSync(csLite, resolve(distDir, "csinterface-lite.js"));
}

// Mirror built static bundle into cep/ so the CEP folder stays runnable directly.
for (const file of ["index.html", "app.js", "motion-lab.js", "rel-presets.js", "release.json", "styles.css", "csinterface-lite.js"]) {
  const src = resolve(distDir, file);
  if (existsSync(src)) {
    copyFileSync(src, resolve(cepDir, file));
  }
}

console.log("Synced ui/dist and cep/ static assets.");
