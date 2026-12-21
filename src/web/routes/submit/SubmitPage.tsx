import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormProvider, useForm, type FieldErrors, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, CheckCircle2 } from 'lucide-react';
import type { DraftResponse, FormOptions, SubmitInput, SubmitPayload } from '../../../lib/schema/submit';
import { CORE_FIELD_NAMES, SubmitSchema } from '../../../lib/schema/submit';
import { api, ApiError } from '@/lib/api';
import { useFormOptions } from '@/hooks/useFormOptions';
import { Button } from '@/components/ui/button';
import { FullPageLoading, StatePanel } from '@/components/states/StatePanel';
import { cn } from '@/lib/utils';
import { SearchStep } from './SearchStep';
import { CoreStep } from './CoreStep';
import { DetailStep } from './DetailStep';
import { ReviewStep } from './ReviewStep';
import { ReadyPanel } from './ReadyPanel';
import { draftPayload, emptyValues, valuesFromDraft } from './formValues';

type Step = 0 | 1 | 2 | 3;
const STEPS: Array<{ step: Step; label: string }> = [
  { step: 0, label: 'Search' },
  { step: 1, label: 'Request' },
  { step: 2, label: 'More detail' },
  { step: 3, label: 'Review' },
];

type Issues = { issues?: Array<{ path: string; message: string }> };

/** Multi-selects whose element issues (regionIds.2) are shown on the field as a whole. */
const ID_LIST = /^(businessUnitIds|regionIds|details\.systemIds)\.\d+$/;
const fieldOf = (path: string) => path.replace(ID_LIST, '$1');

/** The first field with an error, in form order (errors are keyed in schema order). */
function firstErrorPath(errors: FieldErrors, prefix = ''): string | null {
  for (const [key, value] of Object.entries(errors)) {
    if (!value || typeof value !== 'object' || key === 'ref') continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof (value as { message?: unknown }).message === 'string') return path;
    const nested = firstErrorPath(value as FieldErrors, path);
    if (nested) return nested;
  }
  return null;
}
const stepOf = (path: string): Step => (path.startsWith('details') ? 2 : 1);

/** /submit (new request) and /submit/:ref (continue your own draft). */
export function SubmitPage() {
  const { ref } = useParams();
  const location = useLocation();
  const options = useFormOptions();
  const draft = useQuery({
    queryKey: ['draft', ref],
    queryFn: () => api<DraftResponse>(`/api/requests/${ref}/draft`),
    enabled: Boolean(ref),
    retry: false,
    // Fetched once per visit: no refetch while editing, and nothing cached once the page is left, so
    // reopening a draft always shows what was last saved.
    staleTime: Infinity,
    gcTime: 0,
  });

  if (options.isPending || (ref && draft.isPending)) return <FullPageLoading />;
  if (options.isError) {
    return (
      <StatePanel
        tone="error"
        title="The form couldn't load"
        action={
          <Button variant="secondary" onClick={() => void options.refetch()}>
            Try again
          </Button>
        }
      >
        {options.error.message}
      </StatePanel>
    );
  }
  if (ref && draft.isError) {
    return (
      <StatePanel
        title="This draft isn't available"
        action={
          <Button asChild variant="secondary">
            <Link to="/requests/mine">Go to My requests</Link>
          </Button>
        }
      >
        It may have been submitted or discarded already. Your requests and drafts are in My requests.
      </StatePanel>
    );
  }
  return (
    <SubmitForm
      // A new navigation (e.g. "Submit another request") starts a fresh form.
      key={`${ref ?? 'new'}:${location.key}`}
      options={options.data}
      draftRef={ref ?? null}
      initial={
        draft.data
          ? valuesFromDraft(draft.data.values)
          : // A new request starts with the department from the person's last request (they can change it).
            emptyValues(options.data.defaults.departmentId)
      }
    />
  );
}

function SubmitForm({
  options,
  draftRef: initialRef,
  initial,
}: {
  options: FormOptions;
  draftRef: string | null;
  initial: SubmitInput;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>(initialRef ? 1 : 0);
  const [draftRef, setDraftRef] = useState<string | null>(initialRef);
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** A field to focus once its step is on screen (after a failed submit or server issues). */
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const form = useForm<SubmitInput, unknown, SubmitPayload>({
    resolver: zodResolver(SubmitSchema),
    defaultValues: initial,
    mode: 'onTouched',
  });

  // On a step change, focus the field that needs fixing, else the step heading (screen readers and
  // keyboard users). Not on first render: the search box focuses itself.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (focusPath) {
      form.setFocus(focusPath as FieldPath<SubmitInput>);
      setFocusPath(null);
      return;
    }
    headingRef.current?.focus();
  }, [step, submittedRef, focusPath]);

  // Ask before leaving with unsaved answers (in-app navigation and closing the tab).
  const dirty = form.formState.isDirty && !submittedRef;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  /** Put server-side issues on their fields and show the step that holds the first one. */
  function applyServerIssues(err: unknown): boolean {
    const issues = err instanceof ApiError ? (err.body as Issues | null)?.issues : undefined;
    if (!issues?.length) return false;
    for (const issue of issues) {
      form.setError(fieldOf(issue.path) as FieldPath<SubmitInput>, {
        type: 'server',
        message: issue.message,
      });
    }
    const first = fieldOf(issues[0]!.path);
    setStep(stepOf(first));
    setFocusPath(first);
    return true;
  }

  const saveDraft = useMutation({
    mutationFn: async () => {
      const body = JSON.stringify(draftPayload(form.getValues()));
      if (draftRef) {
        await api(`/api/requests/${draftRef}/draft`, { method: 'PUT', body });
        return draftRef;
      }
      return (await api<{ refCode: string }>('/api/requests', { method: 'POST', body })).refCode;
    },
    onMutate: (): void => submit.reset(),
    onSuccess: (ref) => {
      form.reset(form.getValues()); // saved: no longer "unsaved changes"
      setNotice(`Draft saved as ${ref}. Find it any time in My requests.`);
      void queryClient.invalidateQueries({ queryKey: ['my-requests'] });
      if (!draftRef) {
        setDraftRef(ref);
        // Update the address (so a reload reopens the draft) without remounting the form or leaving this step.
        window.history.replaceState(window.history.state, '', `/submit/${ref}`);
      }
    },
    onError: (err) => {
      setNotice(null);
      applyServerIssues(err);
    },
  });

  const submit = useMutation({
    mutationFn: async (payload: SubmitPayload) => {
      const path = draftRef ? `/api/requests/${draftRef}/submit` : '/api/requests/submit';
      return (await api<{ refCode: string }>(path, { method: 'POST', body: JSON.stringify(payload) }))
        .refCode;
    },
    onMutate: (): void => saveDraft.reset(),
    onSuccess: (ref) => {
      setSubmittedRef(ref);
      void queryClient.invalidateQueries({ queryKey: ['my-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['form-options'] }); // department prefill
      void queryClient.removeQueries({ queryKey: ['draft'] });
    },
    onError: (err) => {
      applyServerIssues(err);
    },
  });

  async function next() {
    setNotice(null);
    saveDraft.reset();
    submit.reset();
    if (step === 1) {
      const ok = await form.trigger(
        [...CORE_FIELD_NAMES, 'existingWorkUnknown'] as Array<FieldPath<SubmitInput>>,
        {
          shouldFocus: true,
        },
      );
      if (ok) setStep(2);
    } else if (step === 2) {
      const ok = await form.trigger('details', { shouldFocus: true });
      if (ok) setStep(3);
    }
  }

  const onSubmit = form.handleSubmit(
    (payload) => submit.mutate(payload),
    (errors) => {
      const first = firstErrorPath(errors) ?? 'title';
      setStep(stepOf(first));
      setFocusPath(first);
    },
  );

  if (submittedRef) {
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <CheckCircle2 className="size-8" aria-hidden />
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
          Submitted as {submittedRef}
        </h1>
        <p className="text-sm text-muted">
          IS PMs will review it. You’ll see its status, and any question from a PM, in My requests. Your
          answers are kept exactly as you wrote them.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link to="/requests/mine">Go to My requests</Link>
          </Button>
          <Button variant="secondary" onClick={() => void navigate('/submit')}>
            Submit another request
          </Button>
        </div>
      </div>
    );
  }

  const busy = saveDraft.isPending || submit.isPending;
  const error = submit.error ?? saveDraft.error;
  const errorHasIssues = error instanceof ApiError && Boolean((error.body as Issues | null)?.issues?.length);

  return (
    <FormProvider {...form}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step === 3) void onSubmit(e);
          else void next();
        }}
        className="flex max-w-6xl flex-col gap-6"
      >
        <div className="flex flex-col gap-4">
          <h1 className="text-2xl font-semibold">
            New request{draftRef && <span className="text-muted"> (draft {draftRef})</span>}
          </h1>
          <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]" aria-label="Steps">
            {STEPS.filter((s) => s.step > 0 || !initialRef).map((s, i, all) => (
              <li key={s.step} className="flex items-center gap-2">
                <span
                  aria-current={s.step === step ? 'step' : undefined}
                  className={cn(
                    'flex items-center gap-2 font-medium',
                    s.step === step ? 'text-ink' : s.step < step ? 'text-ink' : 'text-muted',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-6 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums',
                      s.step === step && 'border-accent bg-accent text-white',
                      s.step < step && 'border-navy bg-navy text-white',
                      s.step > step && 'border-line-strong bg-surface',
                    )}
                    aria-hidden
                  >
                    {s.step < step ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                  </span>
                  {s.label}
                </span>
                {i < all.length - 1 && <span className="h-px w-8 bg-line-strong" aria-hidden />}
              </li>
            ))}
          </ol>
        </div>

        <h2 ref={headingRef} tabIndex={-1} className="sr-only">
          Step: {STEPS[step]!.label}
        </h2>

        {step === 0 && (
          <SearchStep
            initial={form.getValues('problem') ?? ''}
            onContinue={(text) => {
              // Carry the person's own words into Problem if they haven't written one yet.
              if (text && !form.getValues('problem')) form.setValue('problem', text, { shouldDirty: true });
              setStep(1);
            }}
          />
        )}
        {(step === 1 || step === 2) && (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="rounded-lg border border-line bg-surface p-6">
              {step === 1 ? <CoreStep options={options} /> : <DetailStep options={options} />}
            </div>
            <ReadyPanel />
          </div>
        )}
        {step === 3 && (
          <div className="rounded-lg border border-line bg-surface p-6">
            <ReviewStep options={options} onEdit={(s) => setStep(s)} />
          </div>
        )}

        {error && !errorHasIssues && (
          <StatePanel
            tone="error"
            title={submit.error ? 'Your request was not submitted' : 'The draft was not saved'}
          >
            {error.message}. Your answers are still here; try again.
          </StatePanel>
        )}
        {error && errorHasIssues && (
          <p role="alert" className="text-sm font-medium text-gap">
            Some answers need another look. They are marked below.
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-muted">
            {notice}
          </p>
        )}

        {step > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
            <Button type="button" variant="ghost" onClick={() => setStep((step - 1) as Step)} disabled={busy}>
              Back
            </Button>
            <Button type="button" variant="secondary" onClick={() => saveDraft.mutate()} disabled={busy}>
              {saveDraft.isPending ? 'Saving…' : 'Save draft'}
            </Button>
            <span className="flex-1" />
            {step === 3 ? (
              <Button type="submit" disabled={busy}>
                {submit.isPending ? 'Submitting…' : 'Submit request'}
              </Button>
            ) : (
              <Button type="submit" disabled={busy}>
                Continue
              </Button>
            )}
          </div>
        )}
      </form>

      {blocker.state === 'blocked' && (
        <div
          role="alertdialog"
          aria-labelledby="leave-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
        >
          <div className="max-w-sm rounded-lg border border-line-strong bg-surface p-5">
            <h2 id="leave-title" className="font-semibold">
              Leave without saving?
            </h2>
            <p className="mt-1 text-sm text-muted">
              Your unsaved answers will be lost. Save a draft to keep them.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" autoFocus onClick={() => blocker.reset()}>
                Stay
              </Button>
              <Button onClick={() => blocker.proceed()}>Leave</Button>
            </div>
          </div>
        </div>
      )}
    </FormProvider>
  );
}
