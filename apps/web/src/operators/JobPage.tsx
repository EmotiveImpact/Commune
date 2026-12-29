import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../live/api";
import { jobPhoto, jobRequest, type Job } from "../live/operators";
import { addDays, daysFrom, longDay, slot, SLOTS } from "./logic";
import { Actions, Btn, Choice, Field, Form, Problem, Status, typed, useCommand, words } from "./parts";
import "./operators.css";

/**
 * One repair, for the plumber its landlord passed it to. The link is the only
 * key: nobody signs in, and there is nowhere else to go from here. It says
 * nothing about who lives in the home.
 */
export function JobPage({ token }: { token: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState<{ ended: boolean; words: string } | null>(null);
  const load = useCallback(async () => {
    setProblem(null);
    try { setJob(await jobRequest(token)); } catch (error) { setProblem({ ended: error instanceof ApiError && error.status === 404, words: words(error) }); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="op job">
      <header><p className="wm">commune.</p></header>
      <main className="one">
        {problem ? <div className="in" role="alert"><h1>{problem.ended ? "This link has ended." : "It couldn’t be opened."}</h1><p>{problem.ended ? "Ask whoever sent it for a new one." : problem.words}</p>
          {problem.ended ? null : <Actions><Btn main onClick={() => void load()}>Try again</Btn></Actions>}</div>
          : !job ? <div className="in" role="status"><p>Opening the job…</p></div>
            : job.status === "fixed" ? <div className="in"><h1>All done.</h1><p>{job.title} is marked as fixed, and {job.operator} and the home have been told. You can close this page.</p></div>
              : <OpenJob token={token} job={job} setJob={setJob} load={load} />}
      </main>
    </div>
  );
}

type Going = Extract<Job, { status: "new" | "booked" }>;

function OpenJob({ token, job, setJob, load }: { token: string; job: Going; setJob: (job: Job) => void; load: () => Promise<void> }) {
  const { today, bookedOn, bookedFrom } = job;
  const [doing, setDoing] = useState<"time" | "fixed" | null>(null);
  const command = useCommand();
  const answer = (input: { fixed: true } | { on: string; from: number }) => command.run(async () => {
    try { setJob(await jobRequest(token, { version: job.version, ...input })); setDoing(null); } catch (error) {
      // The landlord changed it since: show how it stands now, and say so.
      if (error instanceof ApiError && [404, 409].includes(error.status)) await load();
      throw error;
    }
  });
  const booked = job.status === "booked" && doing !== "time";
  const start = bookedOn && daysFrom(today, bookedOn) >= 0 ? bookedOn : addDays(today, 1);
  return (
    <>
      <div className="in"><h1>{job.title}</h1><p>{job.operator} has asked {job.to} to fix this.</p>{job.urgent ? <Status tag={["am", "Can’t wait"]} /> : null}</div>
      <section className="card"><h2>Where</h2><p className="big">{job.reference === job.building ? job.reference : `${job.reference}, ${job.building}`}</p>{job.note ? <p className="pre gap">{job.note}</p> : null}</section>
      {job.detail || job.photo ? <section className="card"><h2>What’s wrong</h2>{job.detail ? <p className="pre">{job.detail}</p> : null}{job.photo ? <Photo token={token} /> : null}</section> : null}
      <section className="card">
        {doing === "fixed" ? <><h2>Is it all done?</h2><p>{job.operator} and the home will be told it’s fixed.</p><Problem words={command.problem} />
          <Actions><Btn onClick={() => setDoing(null)}>Not yet</Btn><Btn main disabled={command.busy} onClick={() => void answer({ fixed: true })}>Yes, it’s fixed</Btn></Actions></>
          : booked ? <><h2>You’re booked</h2><p className="big">{longDay(bookedOn!)}, {slot(bookedFrom!)}</p><Problem words={command.problem} />
            <Actions><Btn onClick={() => setDoing("time")}>Change the time</Btn><Btn main onClick={() => setDoing("fixed")}>It’s fixed</Btn></Actions></>
            : <><h2>When are you coming?</h2><p>{job.operator} and the home are told as soon as you say.</p>
              <Form submit={(form) => {
                const on = typed(form, "day");
                if (!on || daysFrom(today, on) < 0) return command.setProblem("Choose today or later.");
                void answer({ on, from: Number(form.get("from")) });
              }}>
                <div className="two"><Field label="Day" name="day" type="date" min={today} defaultValue={start} /><Choice label="Time" name="from" options={SLOTS.map((from) => [from, slot(from)] as const)} defaultValue={bookedFrom ?? 9} /></div>
                <Problem words={command.problem} />
                <Actions>{job.status === "booked" ? <Btn onClick={() => { command.setProblem(""); setDoing(null); }}>Keep it as it is</Btn> : <Btn onClick={() => setDoing("fixed")}>It’s already fixed</Btn>}<Btn main type="submit" disabled={command.busy}>Tell them</Btn></Actions>
              </Form></>}
      </section>
    </>
  );
}

function Photo({ token }: { token: string }) {
  const [picture, setPicture] = useState("");
  const [problem, setProblem] = useState("");
  const open = useCallback(() => {
    setProblem("");
    jobPhoto(token).then((file) => {
      // The page's rules allow pictures as data only.
      const reader = new FileReader();
      reader.onload = () => setPicture(String(reader.result));
      reader.onerror = () => setProblem("The photo couldn’t be opened.");
      reader.readAsDataURL(file);
    }).catch((error: unknown) => setProblem(words(error)));
  }, [token]);
  useEffect(open, [open]);
  if (picture) return <img className="kept" src={picture} alt="What was sent with the repair" />;
  return problem ? <div className="file"><Problem words={problem} /><Btn onClick={open}>Try again</Btn></div> : <p className="s gap" role="status">Opening the photo…</p>;
}
