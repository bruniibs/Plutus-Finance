import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanLogo, presetOf, suggestPreset } from "../domain/banks";
import { migrate } from "./migrate";
import { emptyState } from "./defaults";

test("selo sugerido pelo nome do banco", () => {
  assert.equal(suggestPreset("Banco do Brasil")?.id, "bb");
  assert.equal(suggestPreset("", "Ourocard Visa")?.id, "bb");
  assert.equal(suggestPreset("Nu Pagamentos")?.id, "nubank");
  assert.equal(suggestPreset("Itaú Unibanco")?.id, "itau");
  assert.equal(suggestPreset("Banco Inter")?.id, "inter");
  assert.equal(suggestPreset("Carteira física"), undefined);
  assert.equal(presetOf("preset:caixa")?.short, "CX");
});

test("logo guardado só se for selo conhecido ou imagem pequena", () => {
  assert.equal(cleanLogo("preset:nubank"), "preset:nubank");
  assert.equal(cleanLogo("preset:inventado"), null);
  assert.equal(cleanLogo("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(cleanLogo("data:image/svg+xml;base64,PHN2Zz4="), null); // SVG pode ter script
  assert.equal(cleanLogo("javascript:alert(1)"), null);
  assert.equal(cleanLogo("data:image/png;base64," + "A".repeat(100_000)), null);
  const s = emptyState();
  s.accounts.push({ id: "a", name: "BB", institution: "Banco do Brasil", type: "corrente", initialBalance: 0, color: "", icon: "landmark", includeInTotal: true, archived: false, logo: "preset:bb" });
  s.accounts.push({ id: "b", name: "X", institution: "", type: "corrente", initialBalance: 0, color: "", icon: "landmark", includeInTotal: true, archived: false, logo: "https://site.com/logo.png" });
  const m = migrate(JSON.parse(JSON.stringify(s)));
  assert.equal(m.accounts[0].logo, "preset:bb");
  assert.equal("logo" in m.accounts[1], false);
});
