import { useRef, useState } from "react";
import { Link } from "wouter";
import { newRequestId } from "../data/requestId";
import { callOperator, storeHomeFile, type OperatorKind } from "../live/operators";
import { forgetHomeInvites } from "../ui/HomeInvite";
import { keptFile } from "./files";
import { Actions, Btn, Choice, Field, FileButton, Form, Problem, typed, useCommand } from "./parts";
import keys from "./keys.jpg";

const KINDS: [OperatorKind, string][] = [["agent", "Letting agent"], ["landlord", "Landlord"], ["company", "Company"]];

/** Signing up as an operator: who they are, then something to check. Also where a refused one tries again. */
export function OperatorSignUp({ note, name: given = "", kind: before = "agent", done }: { note?: string | null; name?: string; kind?: OperatorKind; done: () => Promise<unknown> }) {
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState<OperatorKind>(before);
  const [name, setName] = useState(given);
  const [file, setFile] = useState<File | null>(null);
  const stored = useRef<{ file: File; id: string } | null>(null);
  const request = useRef(newRequestId());
  const command = useCommand();
  return (
    <main className="su">
      <div className="pic"><img src={keys} alt="" /><p className="wm">commune.<small>Operators</small></p><h2>Sponsor a home. Residents run it.</h2></div>
      <div className="fm">
        {step === 1 ? (
          <Form submit={() => { if (name.trim().length < 2) return command.setProblem("Enter a name residents will know."); command.setProblem(""); setStep(2); }}>
            {note ? <div className="box"><p className="t">We couldn’t check you last time</p><p>{note}</p></div> : null}
            <p className="s">1 of 2</p><h1>Tell us who you are</h1>
            <div className="seg">{KINDS.map(([key, words]) => <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}>{words}</button>)}</div>
            <Field label={kind === "landlord" ? "Name residents will know you by" : "Business name"} name="name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="Maple Housing" />
            <Problem words={command.problem} />
            <Actions><Link href="/" className="lk far">Back to Commune</Link><Btn main type="submit">Continue</Btn></Actions>
          </Form>
        ) : (
          <Form submit={(form) => {
            const company = typed(form, "company").replace(/\s/g, "");
            const member = typed(form, "member");
            if (kind === "landlord" ? !file : !/^[a-z\d]{8}$/i.test(company)) return command.setProblem(kind === "landlord" ? "Choose a file." : "A company number has 8 characters.");
            if (kind === "agent" && member.length < 3) return command.setProblem("Enter your membership number.");
            void command.run(async () => {
              if (kind === "landlord" && file && stored.current?.file !== file) stored.current = { file, id: await storeHomeFile("document", await keptFile(file)) };
              await callOperator("start_operator", { p_name: name.trim(), p_kind: kind, p_company_number: kind === "landlord" ? null : company, p_redress_scheme: kind === "agent" ? typed(form, "scheme") : null,
                p_redress_number: kind === "agent" ? member : null, p_document_id: kind === "landlord" ? stored.current?.id ?? null : null, p_request_id: request.current });
              forgetHomeInvites();
              await done();
            });
          }}>
            <p className="s">2 of 2</p><h1>Show us it’s really you</h1><p>Residents trust an invitation with your name on it, so we check everyone first.</p>
            {kind === "landlord" ? <><p className="f">Something with your name and one of your properties on it</p><p className="s">An insurance letter or council tax bill is fine. Only the person checking you can open it.</p><FileButton label="Choose a file" accept="application/pdf,image/*" file={file} choose={setFile} /></>
              : <Field label="Company number" name="company" maxLength={10} placeholder="01234567" />}
            {kind === "agent" ? <><Choice label="Your redress scheme" name="scheme" options={[["tpo", "The Property Ombudsman"], ["prs", "Property Redress"]]} /><Field label="Membership number" name="member" maxLength={20} /></> : null}
            <Problem words={command.problem} />
            <Actions><Btn className="far" onClick={() => { command.setProblem(""); setStep(1); }}>Back</Btn><Btn main type="submit" disabled={command.busy}>{command.busy ? "Sending…" : "Send for checking"}</Btn></Actions>
          </Form>
        )}
      </div>
    </main>
  );
}
