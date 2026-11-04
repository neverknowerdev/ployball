"use client";

// "/reset/#<token>": the page the password-reset email links to. The token
// lives in the URL fragment, so it is never sent to a server or in a Referer.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import "../theme.css";
import { ResetExpired, ResetPassword } from "../components/auth";
import { Card } from "../components/auth/ui";
import { useAuthFlow } from "../components/AuthFlow";
import { useSession } from "../session";
import { api, errorText } from "@/lib/backend";

type State = { s: "loading" } | { s: "valid"; email: string; team?: string } | { s: "expired" } | { s: "error"; message: string };

export default function ResetRoute() {
  const session = useSession();
  const flow = useAuthFlow();
  const router = useRouter();
  const [token, setToken] = useState("");
  const [state, setState] = useState<State>({ s: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const t = decodeURIComponent(window.location.hash.replace(/^#/, "")).trim();
    setToken(t);
    if (!t) return setState({ s: "expired" });
    api()
      .reset_info(t)
      .then((r) => setState(r.__kind__ === "Valid" ? { s: "valid", email: r.Valid.email, team: r.Valid.team_name } : { s: "expired" }))
      .catch((e) => setState({ s: "error", message: errorText(e) }));
  }, []);

  const submit = async (password: string) => {
    if (state.s !== "valid") return;
    setBusy(true);
    setError(undefined);
    try {
      await session.resetPassword(token, state.email, password);
      // Signed in now; the link is spent.
      window.history.replaceState(null, "", window.location.pathname);
      router.push("/");
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col items-center p-4 font-sans mini-app-theme">
      <div className="w-full max-w-md mt-8">
        {state.s === "loading" && <Card className="p-5 text-sm text-gray-600">Checking your link…</Card>}
        {state.s === "error" && <Card className="p-5 text-sm text-red-700">{state.message}</Card>}
        {state.s === "valid" && <ResetPassword email={state.email} team={state.team} busy={busy} error={error} onSubmit={submit} />}
        {state.s === "expired" && <ResetExpired onSendNew={() => flow.openSignIn({ step: "forgot" })} onBack={() => flow.openSignIn()} />}
      </div>
    </div>
  );
}
