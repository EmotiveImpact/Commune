import { useEffect, useImperativeHandle, useReducer, useRef, type KeyboardEvent, type Ref } from 'react';
import { fields, labels as emailLabels, limits, organisations, type Field } from './operator-rules';
import { advance, fresh } from './operator-steps';
import './operators.css';

const support = 'support@ourcommune.io';
const prompts = {
  kind: 'Who do you represent?',
  organisation: 'What’s your organisation called?',
  homes: 'How many homes would you sponsor?',
  contact: 'Where could we reach you?',
  context: 'Anything you’d like to add?',
  review: 'Does this look right?',
  done: 'Thank you. It’s with us.',
};
const labels: Record<Field, string> = { ...emailLabels, kind: 'You are', organisation: 'Organisation', contact: 'Contact email', context: 'Optional note' };
const hints: Record<Field, string> = {
  kind: 'Choose the closest fit. You can go back without losing your answers.',
  organisation: 'If it’s just you, your own name is fine.',
  homes: 'A rough number is fine. Count one shared home as one.',
  contact: 'We’ll reply to this address.',
  context: 'Optional. Please leave out residents’ names and details.',
};
const placeholders = { organisation: 'Maple Housing', homes: '24', contact: 'name@example.com' };
const letters = ['A', 'B', 'C', 'D', 'E'];
const unsent = `That didn’t send. Your answers are still here, so please try again, or email ${support}.`;

/** Opens the form from elsewhere on the card, with a number of homes already in it. */
export type OpenEnquiry = { open: (homes: number) => void };

export function OperatorEnquiry({ ref }: { ref?: Ref<OpenEnquiry> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const trap = useRef<HTMLInputElement>(null);
  // One id per enquiry, so trying again after a lost answer cannot send it twice.
  const requestId = useRef('');
  const [state, dispatch] = useReducer(advance, undefined, fresh);
  const { step, answers, editing, error, consent, sending } = state;
  const done = step === 'done';
  const reviewing = step === 'review';
  const position = done || reviewing ? fields.length + 1 : fields.indexOf(step) + 1;

  useImperativeHandle(ref, () => ({
    open(homes) { dispatch({ type: 'homes', value: String(homes) }); dialog.current?.showModal(); focusStep(); },
  }), []);

  function focusStep() {
    const node = dialog.current;
    if (!node?.open) return;
    node.scrollTop = 0;
    (node.querySelector<HTMLElement>('.oe-step > input, textarea') ?? node.querySelector<HTMLElement>('[data-question]'))?.focus({ preventScroll: true });
  }
  useEffect(() => { focusStep(); }, [step]);
  useEffect(() => {
    if (error && !reviewing) dialog.current?.querySelector<HTMLElement>('.oe-step > input, textarea, [aria-pressed]')?.focus();
  }, [error, reviewing]);

  async function send() {
    if (sending) return;
    const next = advance(state, { type: 'send' });
    dispatch({ type: 'send' });
    if (!next.sending) return;
    requestId.current ||= crypto.randomUUID();
    try {
      const response = await fetch('/api/operator-enquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...next.answers, requestId: requestId.current, website: trap.current?.value ?? '' }),
        signal: AbortSignal.timeout(15000),
      });
      dispatch(response.ok ? { type: 'sent' } : { type: 'failed', error: unsent });
    } catch {
      dispatch({ type: 'failed', error: unsent });
    }
  }

  function keys(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.repeat) return;
    if (step === 'kind' && !event.metaKey && !event.ctrlKey) {
      const choice = organisations[letters.indexOf(event.key.toUpperCase())];
      if (choice) { event.preventDefault(); dispatch({ type: 'choose', value: choice }); }
    }
    if (event.key !== 'Enter' || reviewing || done) return;
    if (event.target instanceof HTMLInputElement
      || (event.target instanceof HTMLTextAreaElement && (event.ctrlKey || event.metaKey))) {
      event.preventDefault();
      dispatch({ type: 'next' });
    }
  }

  return <>
    <button type="button" className="l-button" ref={trigger} aria-haspopup="dialog"
      onClick={() => { dialog.current?.showModal(); focusStep(); }}>Talk to us</button>
    <dialog className="oe" ref={dialog} aria-labelledby="oe-title" aria-describedby="oe-privacy oe-notice"
      onKeyDown={keys} onClose={() => {
        // Keep the answers if they were not sent; start again once they were.
        if (done) { dispatch({ type: 'reset' }); requestId.current = ''; }
        trigger.current?.focus({ preventScroll: true });
      }}>
      <div className="oe-layout">
        <aside className="oe-story">
          <img src="/t/g-new-kitchen-pair.jpg" alt="" loading="lazy" />
          <span className="l-wordmark">commune.</span>
          <div><strong>Support a home. <br />Respect its privacy.</strong>
            <p id="oe-privacy">Residents choose whether to accept. Sponsorship covers the cost and gives no access to household records.</p>
          </div>
        </aside>
        <div className="oe-main">
          <header>
            <span>Operator enquiry</span>
            <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
          </header>
          {!done && <div className="oe-progress">
            <span aria-live="polite">Step {position} of {fields.length + 1}</span>
            <progress aria-label="Enquiry progress" max={fields.length + 1} value={position} />
          </div>}
          {/* A field people never see. Anything typed into it came from a script. */}
          <input ref={trap} className="oe-trap" name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          <section key={step} className="oe-step">
            <h2 data-question="" id="oe-title" tabIndex={-1}>{prompts[step]}</h2>
            {!done && !reviewing && <p id="oe-hint">{hints[step]}</p>}
            {step === 'kind' ? <div className="oe-options">
              {organisations.map((choice, i) => <button key={choice} type="button" aria-keyshortcuts={letters[i]}
                aria-pressed={answers.kind === choice} onClick={() => dispatch({ type: 'choose', value: choice })}>
                <kbd aria-hidden="true">{letters[i]}</kbd>{choice}<span aria-hidden="true">→</span>
              </button>)}
            </div> : step === 'context' ? <>
              <textarea aria-label={labels.context} rows={4} maxLength={limits.context}
                value={answers.context} placeholder="We’d like to try it with a few homes…"
                aria-describedby="oe-title oe-hint" onChange={e => dispatch({ type: 'answer', value: e.target.value })} />
              <small>{answers.context.length}/{limits.context}</small>
            </> : reviewing ? <>
              <dl>{fields.map(field => <div key={field}>
                <dt>{labels[field]}</dt><dd>{answers[field] || 'Skipped'}</dd>
                <dd><button type="button" disabled={sending} aria-label={`Edit ${labels[field]}`} onClick={() => dispatch({ type: 'edit', field })}>Edit</button></dd>
              </div>)}</dl>
              <label className="oe-check"><input type="checkbox" checked={consent} disabled={sending} aria-invalid={!!error && !consent}
                aria-describedby={error ? 'oe-error' : undefined} onChange={e => dispatch({ type: 'consent', value: e.target.checked })} />
                Commune can use these details to reply to me.</label>
            </> : done ? <p>We’ll reply to {answers.contact}. Nothing is set up and nothing is charged until we’ve spoken.</p>
              : <input aria-label={labels[step]} type={step === 'contact' ? 'email' : 'text'} enterKeyHint="next"
                autoComplete={step === 'contact' ? 'email' : step === 'organisation' ? 'organization' : 'off'}
                autoCapitalize={step === 'organisation' ? 'words' : 'none'}
                inputMode={step === 'homes' ? 'numeric' : undefined} maxLength={limits[step]}
                placeholder={placeholders[step]} value={answers[step]} spellCheck={false} aria-invalid={!!error}
                aria-describedby={error ? 'oe-title oe-hint oe-error' : 'oe-title oe-hint'} onChange={e => dispatch({ type: 'answer', value: e.target.value })} />}
            {error && <p id="oe-error" role="alert">{error}</p>}
            <div className="oe-actions">
              {done ? <button type="button" className="l-button" onClick={() => dialog.current?.close()}>Close</button>
              : <>
                <button type="button" className="oe-back" disabled={sending} onClick={() => step === 'kind' && !editing
                  ? dialog.current?.close() : dispatch({ type: 'back' })}>← {editing ? 'Cancel edit' : 'Back'}</button>
                {step === 'context' && <button type="button" onClick={() => dispatch({ type: 'skip' })}>Skip</button>}
                {step !== 'kind' && <button className="l-button" type="button" disabled={sending}
                  onClick={() => reviewing ? void send() : dispatch({ type: 'next' })}>
                  {reviewing ? sending ? 'Sending…' : 'Send enquiry' : editing ? 'Save change' : step === 'context' ? 'Review answers' : 'Continue'}
                </button>}
              </>}
            </div>
          </section>
          <p id="oe-notice">We use your answers only to reply to you. <a href="https://app.ourcommune.io/privacy" target="_blank" rel="noreferrer">Privacy</a></p>
        </div>
      </div>
    </dialog>
  </>;
}
