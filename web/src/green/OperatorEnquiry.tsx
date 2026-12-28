import { useEffect, useReducer, useRef, type KeyboardEvent } from 'react';
import { advance, fields, fresh, organisations, type Field } from './operator-steps';
import './operator-enquiry.css';

const prompts = {
  kind: 'Who do you represent?',
  organisation: 'What’s your organisation called?',
  homes: 'How many homes would you sponsor?',
  contact: 'Where could we reach you?',
  context: 'Anything you’d like to add?',
  review: 'Does this look right?',
  done: 'That’s the whole preview.',
};
const labels: Record<Field, string> = {
  kind: 'Organisation type', organisation: 'Organisation', homes: 'Homes', contact: 'Contact email', context: 'Optional note',
};
const hints: Record<Field, string> = {
  kind: 'Choose the closest fit. You can go back without losing your answers.',
  organisation: 'Use a fictional name for this walkthrough.',
  homes: 'A rough number is fine. Count one shared home as one door.',
  contact: 'Use a sample email ending in @example.com. Nothing will be sent.',
  context: 'Optional. Leave out addresses, names and resident details.',
};
const placeholders = { organisation: 'Maple Housing', homes: '24', contact: 'alex@example.com' };
const letters = ['A', 'B', 'C', 'D'];

export function OperatorEnquiry() {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [state, dispatch] = useReducer(advance, undefined, fresh);
  const { step, answers, editing, error, consent } = state;
  const done = step === 'done';
  const reviewing = step === 'review';
  const position = done || reviewing ? fields.length + 1 : fields.indexOf(step) + 1;

  function focusStep() {
    const node = dialog.current;
    if (!node?.open) return;
    node.scrollTop = 0;
    (node.querySelector<HTMLElement>('input:not([type=checkbox]), textarea') ?? node.querySelector<HTMLElement>('[data-question]'))?.focus({ preventScroll: true });
  }
  useEffect(() => { focusStep(); }, [step]);
  useEffect(() => {
    if (error) dialog.current?.querySelector<HTMLElement>('input, textarea, [aria-pressed]')?.focus();
  }, [error]);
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
      onKeyDown={keys} onClose={() => { dispatch({ type: 'reset' }); trigger.current?.focus({ preventScroll: true }); }}>
      <div className="oe-layout">
        <aside className="oe-story">
          <img src="/t/g-new-kitchen-pair.jpg" alt="" />
          <span className="l-wordmark">commune.</span>
          <div><strong>Support a home. <br />Respect its privacy.</strong>
            <p id="oe-privacy">Residents choose whether to accept. Sponsorship covers the cost and gives no access to household records.</p>
          </div>
        </aside>
        <div className="oe-main">
          <header>
            <span>Operator enquiry · Preview</span>
            <button type="button" aria-label="Close preview" onClick={() => dialog.current?.close()}>×</button>
          </header>
          {!done && <div className="oe-progress">
            <span aria-live="polite">Step {position} of {fields.length + 1}</span>
            <progress aria-label="Enquiry progress" max={fields.length + 1} value={position} />
          </div>}
          <section key={step} className="oe-step">
            <h2 data-question="" id="oe-title" tabIndex={-1}>{prompts[step]}</h2>
            {!done && !reviewing && <p id="oe-hint">{hints[step]}</p>}
            {step === 'kind' ? <div className="oe-options">
              {organisations.map((choice, i) => <button key={choice} type="button" aria-keyshortcuts={letters[i]}
                aria-pressed={answers.kind === choice} onClick={() => dispatch({ type: 'choose', value: choice })}>
                <kbd aria-hidden="true">{letters[i]}</kbd>{choice}<span aria-hidden="true">→</span>
              </button>)}
            </div> : step === 'context' ? <>
              <textarea aria-label={labels.context} rows={4} autoComplete="off" autoCorrect="off" maxLength={360} spellCheck={false}
                value={answers.context} placeholder="We’re exploring a pilot for a few homes…"
                aria-describedby="oe-title oe-hint" onChange={e => dispatch({ type: 'answer', value: e.target.value })} />
              <small>Ctrl or ⌘ + Enter to continue · {answers.context.length}/360</small>
            </> : reviewing ? <>
              <dl>{fields.map(field => <div key={field}>
                <dt>{labels[field]}</dt><dd>{answers[field] || 'Skipped'}</dd>
                <dd><button type="button" aria-label={`Edit ${labels[field]}`} onClick={() => dispatch({ type: 'edit', field })}>Edit</button></dd>
              </div>)}</dl>
              <label className="oe-check"><input type="checkbox" checked={consent} aria-invalid={!!error}
                aria-describedby={error ? 'oe-error' : undefined} onChange={e => dispatch({ type: 'consent', value: e.target.checked })} />
                I agree to use these sample answers for this preview only.</label>
            </> : done ? <p>Your sample answers have been cleared. Nothing was sent, no account was opened and no homes were enrolled.</p>
              : <input aria-label={labels[step]} type={step === 'contact' ? 'email' : 'text'} autoComplete="off" autoCorrect="off"
                inputMode={step === 'homes' ? 'numeric' : undefined} maxLength={step === 'homes' ? 9 : 80}
                placeholder={placeholders[step]} value={answers[step]} spellCheck={false} aria-invalid={!!error}
                aria-describedby={error ? 'oe-title oe-hint oe-error' : 'oe-title oe-hint'} onChange={e => dispatch({ type: 'answer', value: e.target.value })} />}
            {error && <p id="oe-error" role="alert">{error}</p>}
            <div className="oe-actions">
              {done ? <button type="button" className="l-button" onClick={() => dialog.current?.close()}>Back to pricing</button>
              : <>
                <button type="button" className="oe-back" onClick={() => step === 'kind' && !editing
                  ? dialog.current?.close() : dispatch({ type: 'back' })}>← {editing ? 'Cancel edit' : 'Back'}</button>
                {step === 'context' && <button type="button" onClick={() => dispatch({ type: 'skip' })}>Skip</button>}
                {step !== 'kind' && <button className="l-button" type="button"
                  onClick={() => dispatch({ type: reviewing ? 'finish' : 'next' })}>
                  {reviewing ? 'Finish demo' : editing ? 'Save change' : step === 'context' ? 'Review answers' : 'Continue'}
                </button>}
              </>}
            </div>
          </section>
          <p id="oe-notice">Use sample details only. Nothing is saved or sent.</p>
        </div>
      </div>
    </dialog>
  </>;
}
