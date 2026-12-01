import React, { useEffect, useState } from "react";
import { LuArrowLeft, LuEye, LuEyeOff, LuKeyRound, LuLoaderCircle, LuLock, LuRefreshCw, LuSend, LuWifiOff } from "react-icons/lu";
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
  const [canReset, setCanReset] = useState(false);
  const [forgot, setForgot] = useState(false);
  useEffect(() => { api.health().then((h) => { setInviteRequired(!!h.inviteRequired); setCanReset(!!h.telegramReset); }).catch(() => { /* sem conexão: o envio mostra o erro */ }); }, []);

  if (forgot) return <Forgot logo={logo} initialEmail={email} onBack={() => { setForgot(false); setError(null); }} />;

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
          {mode === "login" && canReset && (
            <button type="button" className="auth-link" onClick={() => { setForgot(true); setError(null); }}>Esqueci minha senha</button>
          )}
        </form>
      </div>
    </div>
  );
}

/** Esqueci a senha: 1) pede o código no Telegram vinculado; 2) código + senha nova (já entra). */
function Forgot({ logo, initialEmail, onBack }: { logo: React.ReactNode; initialEmail: string; onBack: () => void }) {
  const { resetPassword } = useStore();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const msg = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "Algo deu errado.");
  const ask = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null); setBusy(true);
    try {
      await api.forgotPassword(email);
      setStep("code");
      setInfo("Se esse e-mail tem uma conta com o Telegram vinculado, o código chegou lá agora (vale 15 minutos).");
    } catch (err) { setError(msg(err)); }
    setBusy(false);
  };
  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < 8) return setError("A nova senha precisa ter pelo menos 8 caracteres.");
    if (next !== again) return setError("As duas senhas novas não são iguais.");
    setBusy(true);
    try { await resetPassword(email, code, next); } catch (err) { setError(msg(err)); setBusy(false); }
  };

  return (
    <div className="onb">
      <div className="onb-in auth">
        {logo}
        <h1>Esqueceu a senha?</h1>
        <p>{step === "email"
          ? <>Mandamos um código pelo <b>Telegram</b> vinculado à sua conta (Configurações → Telegram). Com ele você cria uma senha nova.</>
          : <>Digite o código que chegou no Telegram e escolha a senha nova. Os outros aparelhos serão desconectados.</>}</p>
        {step === "email" ? (
          <form className="auth-card" onSubmit={ask} noValidate>
            <Field label="E-mail da conta">{(id) => <input id={id} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
            {error && <p className="auth-err" role="alert">{error}</p>}
            <Button variant="primary" className="full" type="submit" disabled={busy || !email} icon={<LuSend />}>{busy ? "Aguarde…" : "Mandar código no Telegram"}</Button>
            <p className="auth-note">Não vinculou o Telegram? Aí não dá para recuperar por aqui — fale com quem cuida deste Plutus.</p>
            <button type="button" className="auth-link" onClick={onBack}><LuArrowLeft /> Voltar para entrar</button>
          </form>
        ) : (
          <form className="auth-card" onSubmit={reset} noValidate>
            {info && <p className="auth-ok" role="status">{info}</p>}
            <Field label="Código do Telegram">{(id) => <input id={id} className="code-in" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={12} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Ex.: K7P2XQ9M" required autoFocus />}</Field>
            <Field label="Nova senha" hint="Pelo menos 8 caracteres.">{(id) => (
              <div className="pw">
                <input id={id} type={show ? "text" : "password"} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={8} />
                <button type="button" className="pw-eye" aria-label={show ? "Esconder senha" : "Mostrar senha"} onClick={() => setShow(!show)}>{show ? <LuEyeOff /> : <LuEye />}</button>
              </div>
            )}</Field>
            <Field label="Repita a nova senha">{(id) => <input id={id} type={show ? "text" : "password"} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />}</Field>
            {error && <p className="auth-err" role="alert">{error}</p>}
            <Button variant="primary" className="full" type="submit" disabled={busy || !code || !next || !again} icon={<LuKeyRound />}>{busy ? "Aguarde…" : "Salvar senha nova e entrar"}</Button>
            <div className="auth-links">
              <button type="button" className="auth-link" disabled={busy} onClick={() => ask()}>Mandar outro código</button>
              <button type="button" className="auth-link" onClick={onBack}><LuArrowLeft /> Voltar</button>
            </div>
          </form>
        )}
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
