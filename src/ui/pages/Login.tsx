import React, { useEffect, useState } from "react";
import { LuEye, LuEyeOff, LuLoaderCircle, LuLock, LuRefreshCw, LuWifiOff } from "react-icons/lu";
import { useStore } from "../../store/store";
import { api, ApiError } from "../../store/api";
import { Button, Field, Segmented } from "../components/kit";

export function Login({ logo }: { logo: React.ReactNode }) {
  const { login, register, session } = useStore();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(session.status === "anon" ? session.reason ?? null : null);
  const [invite, setInvite] = useState("");
  const [inviteRequired, setInviteRequired] = useState(false);
  useEffect(() => { api.health().then((h) => setInviteRequired(!!h.inviteRequired)).catch(() => { /* sem conexão: o envio mostra o erro */ }); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "register" && password.length < 8) { setError("A senha precisa ter pelo menos 8 caracteres."); return; }
    setBusy(true);
    try {
      await (mode === "login" ? login(email, password) : register(email, password, inviteRequired ? invite : undefined));
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Algo deu errado.");
      setBusy(false);
    }
  };

  return (
    <div className="onb">
      <div className="onb-in auth">
        {logo}
        <h1>{mode === "login" ? "Que bom te ver de novo." : "Crie sua conta."}</h1>
        <p>{mode === "login" ? "Entre para ver suas contas, cartões e a projeção dos próximos dias." : "Seus dados ficam guardados no servidor, separados dos de qualquer outra pessoa, e acessíveis de qualquer aparelho."}</p>
        <form className="auth-card" onSubmit={submit} noValidate>
          <Segmented label="Entrar ou criar conta" value={mode} onChange={(m) => { setMode(m); setError(null); }} options={[{ value: "login", label: "Entrar" }, { value: "register", label: "Criar conta" }]} />
          <Field label="E-mail">{(id) => <input id={id} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
          <Field label="Senha" hint={mode === "register" ? "Pelo menos 8 caracteres." : undefined}>{(id) => (
            <div className="pw">
              <input id={id} type={show ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "register" ? 8 : undefined} />
              <button type="button" className="pw-eye" aria-label={show ? "Esconder senha" : "Mostrar senha"} onClick={() => setShow(!show)}>{show ? <LuEyeOff /> : <LuEye />}</button>
            </div>
          )}</Field>
          {mode === "register" && inviteRequired && (
            <Field label="Código de convite" hint="Este Plutus é privado: peça o código a quem cuida dele.">{(id) => <input id={id} autoComplete="off" value={invite} onChange={(e) => setInvite(e.target.value)} required />}</Field>
          )}
          {error && <p className="auth-err" role="alert">{error}</p>}
          <Button variant="primary" className="full" type="submit" disabled={busy || !email || !password || (mode === "register" && inviteRequired && !invite)} icon={<LuLock />}>
            {busy ? "Aguarde…" : mode === "login" ? "Entrar" : "Criar conta e entrar"}
          </Button>
        </form>
      </div>
    </div>
  );
}

export function Unreachable({ logo }: { logo: React.ReactNode }) {
  const { retryConnection } = useStore();
  return (
    <div className="onb">
      <div className="onb-in auth">
        {logo}
        <h1>Não consegui falar com o servidor.</h1>
        <p><LuWifiOff style={{ verticalAlign: "-3px" }} /> Verifique a conexão. Se estiver rodando no seu computador, confira se o servidor está ligado (<code>npm run dev</code> ou <code>npm start</code>).</p>
        <div className="btn-row"><Button variant="primary" icon={<LuRefreshCw />} onClick={retryConnection}>Tentar de novo</Button></div>
      </div>
    </div>
  );
}

export function Loading({ logo }: { logo: React.ReactNode }) {
  // no plano gratuito o servidor dorme sem uso; a primeira resposta pode levar até um minuto
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 2500); return () => clearTimeout(t); }, []);
  return (
    <div className="onb" aria-busy="true">
      <div className="onb-in auth">
        <div className="loading">{logo}</div>
        {slow && (
          <p className="wake" role="status">
            <LuLoaderCircle className="spin" /> Acordando o servidor… Quando o Plutus fica um tempo sem uso, a primeira abertura pode levar até um minuto.
          </p>
        )}
      </div>
    </div>
  );
}
