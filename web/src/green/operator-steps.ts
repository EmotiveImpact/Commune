// The steps of the operator enquiry, one question at a time. The form sends
// the answers; this decides which step comes next and what may be sent.
import { fields, problem, type Answers, type Field } from './operator-rules';

export type Step = Field | 'review' | 'done';
export type Enquiry = {
  step: Step;
  answers: Answers;
  editing: boolean;
  prior: string;
  consent: boolean;
  sending: boolean;
  error: string;
};
export const fresh = (): Enquiry => ({
  step: 'kind', answers: { kind: '', organisation: '', homes: '', contact: '', context: '' },
  editing: false, prior: '', consent: false, sending: false, error: '',
});

export type Action =
  | { type: 'answer'; value: string }
  | { type: 'homes'; value: string }
  | { type: 'choose'; value: string }
  | { type: 'reset' | 'back' | 'next' | 'send' | 'sent' | 'skip' }
  | { type: 'failed'; error: string }
  | { type: 'edit'; field: Field }
  | { type: 'consent'; value: boolean };

export function advance(state: Enquiry, action: Action): Enquiry {
  if (action.type === 'reset') return fresh();
  if (state.step === 'done') return state;
  if (state.sending) {
    if (action.type === 'sent') return { ...state, sending: false, error: '', step: 'done' };
    if (action.type === 'failed') return { ...state, sending: false, error: action.error };
    return state;
  }
  const clean = { ...state, error: '' };
  if (action.type === 'homes') return { ...clean, answers: { ...state.answers, homes: action.value } };
  if (state.step === 'review') {
    if (action.type === 'edit') return { ...clean, editing: true, prior: state.answers[action.field], step: action.field };
    if (action.type === 'back') return { ...clean, step: 'context' };
    if (action.type === 'consent') return { ...clean, consent: action.value };
    if (action.type !== 'send') return state;
    for (const field of fields) {
      const error = problem(field, state.answers[field]);
      if (error) return { ...clean, step: field, editing: true, prior: state.answers[field], error };
    }
    if (!state.consent) return { ...clean, error: 'Tick the box so we can reply to you.' };
    return { ...clean, sending: true };
  }

  const step = state.step;
  const index = fields.indexOf(step);
  if (action.type === 'back') {
    if (state.editing) return { ...clean, step: 'review', editing: false, prior: '', answers: { ...state.answers, [step]: state.prior } };
    return { ...clean, step: fields[Math.max(0, index - 1)] };
  }
  if (action.type === 'answer') return { ...clean, answers: { ...state.answers, [step]: action.value } };
  if (action.type === 'skip' && step !== 'context') return state;
  if (action.type === 'choose' && step !== 'kind') return state;
  if (action.type !== 'next' && action.type !== 'skip' && action.type !== 'choose') return state;
  const value = action.type === 'skip' ? '' : action.type === 'choose' ? action.value : state.answers[step].trim();
  const error = problem(step, value);
  if (error) return { ...clean, error };
  return {
    ...clean, answers: { ...state.answers, [step]: value }, editing: false, prior: '',
    step: state.editing ? 'review' : fields[index + 1] ?? 'review',
  };
}
