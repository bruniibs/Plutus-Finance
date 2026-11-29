import React, { useCallback, useState } from "react";
import { LuKeyRound, LuLogOut, LuTrash2 } from "react-icons/lu";
import { useStore } from "../../store/store";
import { api } from "../../store/api";
import { Button, Field, Modal, Panel } from "./kit";

type Dialog = null | "password" | "delete";

/** Conta do usuário: e-mail, troca de senha, sair e excluir a conta. */
export function AccountPanel() {
  const { user, logout, notify } = useStore();
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = useCallback(() => setDialog(null), []);
  if (!user) return null;
  const since = new Date(user.createdAt).toLocaleDateString("pt-BR");
  return (
    <Panel title="Sua conta">
      <div className="stackf">
        <dl className="facts">
          <div className="full"><dt>E-mail</dt><dd>{user.email}</dd></div>
          <div><dt>Conta criada em</dt><dd>{since}</dd></div>
        </dl>
        <div className="btn-row">
          <Button variant="soft" icon={<LuKeyRound />} onClick={() => setDialog("password")}>Trocar senha</Button>
          <Button icon={<LuLogOut />} onClick={logout}>Sair</Button>
        </div>
        <div className="btn-row">
          <Button variant="danger" icon={<LuTrash2 />} onClick={() => setDialog("delete")}>Excluir minha conta</Button>
        </div>
      </div>
      {dialog === "password" && <PasswordDialog onClose={close} onDone={() => { close(); notify("Senha trocada. Outros aparelhos conectados precisarão entrar de novo."); }} />}
      {dialog === "delete" && <DeleteDialog onClose={close} onDone={async () => { close(); await logout(); notify("Conta excluída. Seus dados foram apagados do servidor."); }} />}
    </Panel>
  );
}

function PasswordDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (next.length < 8) return setError("A nova senha precisa ter pelo menos 8 caracteres.");
    if (next !== again) return setError("As duas senhas novas não são iguais.");
    setBusy(true); setError(null);
    try { await api.changePassword(current, next); onDone(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Trocar senha" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={busy || !current || !next} onClick={() => submit()}>{busy ? "Aguarde…" : "Trocar senha"}</Button></>}>
      <form className="stackf" onSubmit={submit}>
        <Field label="Senha atual">{(id) => <input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
        <Field label="Nova senha" hint="Pelo menos 8 caracteres.">{(id) => <input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
        <Field label="Repita a nova senha">{(id) => <input id={id} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}</Field>
        {error && <p className="auth-err" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function DeleteDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true); setError(null);
    try { await api.deleteAccount(password); onDone(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Excluir conta" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" disabled={busy || !password} onClick={() => submit()}>{busy ? "Aguarde…" : "Excluir para sempre"}</Button></>}>
      <form className="stackf" onSubmit={submit}>
        <p>Sua conta e <b>todos os seus dados</b> (contas, cartões, lançamentos, metas) serão apagados do servidor. <b>Não dá para desfazer.</b> Se quiser guardar algo, baixe um backup antes.</p>
        <Field label="Confirme com sua senha">{(id) => <input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        {error && <p className="auth-err" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
