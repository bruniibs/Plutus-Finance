import React from "react";
import { LuCircleCheck, LuDownload, LuShare, LuSquarePlus } from "react-icons/lu";
import { useStore } from "../../store/store";
import { useInstall } from "../pwa";
import { Button, Panel } from "./kit";

/** Configurações → instalar o Plutus como app (tela inicial do celular ou do computador). */
export function InstallPanel() {
  const inst = useInstall();
  const { notify } = useStore();
  return (
    <Panel title="App no celular e no computador">
      <div className="stackf">
        {inst.installed ? (
          <p className="inst-ok"><LuCircleCheck /> O Plutus está instalado neste aparelho.</p>
        ) : inst.canPrompt ? (
          <>
            <p className="hint">Instale o Plutus para abrir direto da tela inicial, em tela cheia, como um app — sem barra do navegador.</p>
            <div className="btn-row">
              <Button variant="primary" icon={<LuDownload />} onClick={async () => { if (await inst.install()) notify("Plutus instalado. Procure o ícone na tela inicial."); }}>Instalar o Plutus</Button>
            </div>
          </>
        ) : inst.iosManual ? (
          <>
            <p className="hint">No iPhone ou iPad, a instalação é pelo Safari:</p>
            <ol className="inst-steps">
              <li>Toque em <b>Compartilhar</b> <LuShare aria-label="ícone de compartilhar" /> na barra do Safari.</li>
              <li>Escolha <b>Adicionar à Tela de Início</b> <LuSquarePlus aria-label="ícone de adicionar" />.</li>
              <li>Toque em <b>Adicionar</b>. O ícone do Plutus aparece na tela inicial.</li>
            </ol>
          </>
        ) : (
          <>
            <p className="hint">Abra este site no celular — no Android pelo Chrome, no iPhone pelo Safari — e use a opção <b>Instalar app</b> ou <b>Adicionar à tela inicial</b> do navegador.</p>
            <p className="hint">No computador, o Chrome e o Edge mostram um ícone de instalar na barra de endereço.</p>
          </>
        )}
        <p className="foot-note">O app instalado guarda só a tela do Plutus no aparelho, para abrir mais rápido. Seus dados financeiros continuam apenas na sua conta, no servidor.</p>
      </div>
    </Panel>
  );
}
