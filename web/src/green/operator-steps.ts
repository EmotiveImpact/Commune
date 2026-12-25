// In-memory demonstration inspired by Vlume's Contact flow. No delivery step.
export const organisations = ['Housing association', 'Property manager', 'Student accommodation', 'Something else'] as const;
export const fields = ['kind', 'organisation', 'homes', 'contact', 'context'] as const;
export type Field = typeof fields[number];
type Step = Field | 'review' | 'done';
type Answers = Record<Field, string>;
export type Enquiry = {
  step: Step;
  answers: Answers;
  editing: boolean;
  prior: string;
  consent: boolean;
  error: string;
};
export const fresh = (): Enquiry => ({
  step: 'kind', answers: { kind: '', organisation: '', homes: '', contact: '', context: '' },
  editing: false, prior: '', consent: false, error: '',
});

type Action =
  | { type: 'answer'; value: string }
  | { type: 'choose'; value: string }
  | { type: 'reset' | 'back' | 'next' | 'finish' | 'skip' }
  | { type: 'edit'; field: Field }
  | { type: 'consent'; value: boolean };

function validate(field: Field, raw: string): string {
  const value = raw.trim();
  switch (field) {
    case 'kind': return organisations.some(o => o === value) ? '' : 'Choose an organisation type.';
    case 'organisation': return value.length >= 2 && value.length <= 80 ? '' : 'Enter a sample name with 2 to 80 characters.';
    case 'homes': return /^[1-9]\d{0,8}$/.test(value) ? '' : 'Enter a whole number of homes, starting at 1.';
    case 'contact': return /^[a-z0-9][a-z0-9_+-]*(?:\.[a-z0-9_+-]+)*@example\.(?:com|org|net)$/i.test(value) && value.length <= 74
      ? '' : 'Use a fictional address such as alex@example.com.';
    case 'context': return value.length <= 360 ? '' : 'Keep your note to 360 characters.';
  }
}

export function advance(state: Enquiry, action: Action): Enquiry {
  if (action.type === 'reset') return fresh();
  if (state.step === 'done') return state;
  const clean = { ...state, consent: false, error: '' };
  if (state.step === 'review') {
    if (action.type === 'edit' && fields.includes(action.field)) return { ...clean, editing: true, prior: state.answers[action.field], step: action.field };
    if (action.type === 'back') return { ...clean, step: 'context' };
    if (action.type === 'consent') return { ...clean, consent: action.value };
    if (action.type !== 'finish') return state;
    for (const field of fields) {
      const error = validate(field, state.answers[field]);
      if (error) return { ...clean, step: field, editing: true, error };
    }
    if (!state.consent) return { ...clean, error: 'Tick the box to confirm this is a demo.' };
    return { ...fresh(), step: 'done' };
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
  const error = validate(step, value);
  if (error) return { ...clean, error };
  return {
    ...clean, answers: { ...state.answers, [step]: value }, editing: false, prior: '',
    step: state.editing ? 'review' : fields[index + 1] ?? 'review',
  };
}
