import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { WebBuilder } from "../agents/deps.js";

// Deterministic builder for e2e and offline dev (FAKE_GEMINI=1).
export class FakeWebBuilder implements WebBuilder {
  async generate(bundle: BusinessBundle, token: DesignToken): Promise<string> {
    const b = bundle.lead;
    const wa = b.phone.replace(/^\+/, "");
    return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${b.name} — ${b.locality}</title>
<style>
body{font-family:sans-serif;margin:0;background:${token.backgroundColor};color:${token.textColor}}
header{background:${token.primaryColor};color:#fff;padding:2rem 1rem;text-align:center}
main{max-width:640px;margin:0 auto;padding:1rem}
.cta{display:inline-block;background:${token.accentColor};color:#fff;padding:.75rem 1.5rem;border-radius:8px;text-decoration:none}
</style>
</head>
<body>
<header><h1>${b.name}</h1><p>${b.category} · ${b.locality}</p></header>
<main>
<section><p>${bundle.profile.descriptionDraft}</p></section>
<section><p>Telepon: <a href="tel:${b.phone}">${b.phone}</a></p>
<a class="cta" href="https://wa.me/${wa}">Hubungi via WhatsApp</a></section>
</main>
<footer><p>${bundle.scraped.address ?? ""}</p></footer>
</body>
</html>`;
  }
}
