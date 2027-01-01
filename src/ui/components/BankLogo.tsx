import React, { useRef } from "react";
import { LuImagePlus, LuX } from "react-icons/lu";
import { BANK_PRESETS, presetOf, suggestPreset } from "../../domain/banks";
import { useStore } from "../../store/store";
import { IconDot } from "../icons";

/** Logo da conta/cartão: imagem enviada, selo do banco ou (sem nada) o ícone colorido. */
export function BankLogo({ logo, icon, color, size = 36, label }: { logo?: string | null; icon: string; color: string; size?: number; label?: string }) {
  const p = presetOf(logo);
  if (p) {
    return (
      <span className="blogo preset" style={{ width: size, height: size, background: p.bg, color: p.fg, fontSize: Math.round(size * (p.short.length > 3 ? 0.27 : p.short.length > 2 ? 0.32 : 0.4)) }} aria-label={label ?? p.name} role="img">
        {p.short}
      </span>
    );
  }
  if (logo?.startsWith("data:image/")) {
    return <span className="blogo img" style={{ width: size, height: size }}><img src={logo} alt={label ?? ""} /></span>;
  }
  return <IconDot name={icon} color={color} size={size} />;
}

/** Corta no centro em quadrado e reduz para 128 px (fica com poucos KB). */
function squareImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      c.getContext("2d")!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 128, 128);
      URL.revokeObjectURL(url);
      let out = c.toDataURL("image/webp", 0.85);
      if (!out.startsWith("data:image/webp")) out = c.toDataURL("image/png"); // navegador sem WEBP
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Não consegui abrir essa imagem.")); };
    img.src = url;
  });
}

/** Escolher o logo: selo sugerido pelo nome do banco, outros selos, enviar imagem ou usar o ícone. */
export function LogoPicker({ value, onChange, hint, icon, color }: { value: string | null | undefined; onChange: (v: string | null) => void; hint: string; icon: string; color: string }) {
  const { notify } = useStore();
  const file = useRef<HTMLInputElement>(null);
  const suggested = suggestPreset(hint);
  const list = suggested ? [suggested, ...BANK_PRESETS.filter((b) => b !== suggested)] : BANK_PRESETS;
  const isImg = !!value?.startsWith("data:image/");
  return (
    <div className="logo-pick">
      <div className="logo-row" role="radiogroup" aria-label="Logo">
        <button type="button" role="radio" aria-checked={!value} className={`logo-opt ${!value ? "on" : ""}`} onClick={() => onChange(null)} title="Usar o ícone">
          <BankLogo icon={icon} color={color} size={34} />
        </button>
        {isImg && (
          <span className="logo-opt on">
            <BankLogo logo={value} icon={icon} color={color} size={34} />
            <button type="button" className="logo-x" aria-label="Tirar a imagem" onClick={() => onChange(null)}><LuX size={12} /></button>
          </span>
        )}
        {list.map((b) => (
          <button key={b.id} type="button" role="radio" aria-checked={value === `preset:${b.id}`} className={`logo-opt ${value === `preset:${b.id}` ? "on" : ""} ${b === suggested ? "sug" : ""}`}
            onClick={() => onChange(`preset:${b.id}`)} title={b === suggested ? `${b.name} (sugerido)` : b.name}>
            <BankLogo logo={`preset:${b.id}`} icon={icon} color={color} size={34} />
          </button>
        ))}
        <button type="button" className="logo-opt up" onClick={() => file.current?.click()} title="Enviar imagem do logo" aria-label="Enviar imagem do logo"><LuImagePlus size={18} /></button>
      </div>
      <small className="hint">{suggested && value !== `preset:${suggested.id}` && !isImg ? <>Sugestão pelo nome: <b>{suggested.name}</b> (o primeiro da lista). </> : null}Prefere o logo de verdade? Toque em <LuImagePlus size={12} /> e envie uma imagem (um print do app do banco serve).</small>
      <input ref={file} type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        try { onChange(await squareImage(f)); } catch (err) { notify((err as Error).message, "error"); }
      }} />
    </div>
  );
}
