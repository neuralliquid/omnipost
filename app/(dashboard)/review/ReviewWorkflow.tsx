'use client';

/**
 * Review Workflow Client Component
 * Multi-step content review process using Server Actions.
 * Review publishes nothing itself: the final step hands the reviewed text to Create Content,
 * where the user picks connected platforms and the scheduler publishes it.
 */

import { useReducer, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { parseContent, summarizeContent, generateImage } from './actions';
import { initialReviewState, reviewReducer } from './reviewMachine';
import { buildReviewHandoff, saveReviewHandoff } from '@/lib/content/review-handoff';
import { useAuth } from '@/components/providers/AuthProvider';
import { useStepFocus } from '@/hooks/useStepFocus';
import styles from '@/styles/HumanReview.module.css';
import reviewConfig from '@/data/reviewConfig.json';

import type { ReviewStep } from '@/hooks/useReviewProcess';

// Type for review config steps
interface ReviewConfigStep {
  id: string;
  label: string;
}

/**
 * Safely stringify data - handles both string and object data
 */
function stringifyData(data: unknown): string {
  return typeof data === 'string' ? data : JSON.stringify(data);
}

/**
 * Check if image data has an imageUrl property
 */
function hasImageUrl(data: unknown): data is { imageUrl: string } {
  return typeof data === 'object' && data !== null && 'imageUrl' in data;
}

// Submit button with pending state
function SubmitButton({
  children,
  className,
}: Readonly<{ children: React.ReactNode; className?: string }>) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={className || styles.submitButton}>
      {pending ? 'Processing...' : children}
    </button>
  );
}

// Progress bar component
function ProgressBar({
  steps,
  currentStep,
}: Readonly<{
  steps: ReviewConfigStep[];
  currentStep: ReviewStep;
}>) {
  const stepOrder: ReviewStep[] = [
    'input',
    'parsing',
    'summarizing',
    'generating',
    'approving',
    'approved',
  ];
  const currentIndex = stepOrder.indexOf(currentStep);

  return (
    <ol className={styles.progressBar} aria-label="Review steps">
      {steps.map((step, index) => {
        const isCompleted = currentIndex > index;
        const isCurrent = step.id === currentStep;

        return (
          <li
            key={step.id}
            aria-current={isCurrent ? 'step' : undefined}
            className={`${styles.progressStep} ${isCompleted ? styles.completed : ''} ${isCurrent ? styles.current : ''}`}
          >
            <span className={styles.stepNumber} aria-hidden="true">
              {index + 1}
            </span>
            <span className={styles.stepName}>
              {step.label}
              {isCompleted && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// Input step component
function InputStep({
  rawInput,
  setRawInput,
  parseAction,
}: Readonly<{
  rawInput: string;
  setRawInput: (value: string) => void;
  parseAction: (payload: FormData) => void | Promise<void>;
}>) {
  return (
    <form action={parseAction} className={styles.reviewStage}>
      <h2>Step 1: Enter Content</h2>
      <label htmlFor="rawInput" className={styles.inputLabel}>
        Paste your raw content below:
      </label>
      <textarea
        id="rawInput"
        name="rawInput"
        value={rawInput}
        onChange={e => setRawInput(e.target.value)}
        rows={10}
        className={styles.textArea}
        placeholder="Enter your content here..."
        required
      />
      <div className={styles.buttonGroup}>
        <SubmitButton>Parse Content</SubmitButton>
      </div>
    </form>
  );
}

// Summarizing step component
function SummarizingStep({
  parsed,
  summaryAction,
  onReset,
}: Readonly<{
  parsed: unknown;
  summaryAction: (payload: FormData) => void | Promise<void>;
  onReset: () => void;
}>) {
  return (
    <form action={summaryAction} className={styles.reviewStage}>
      <h2>Step 2: Review & Summarize</h2>
      <div className={styles.parsedContent}>
        <h3>Parsed Content:</h3>
        <pre className={styles.preformatted}>{JSON.stringify(parsed, null, 2)}</pre>
      </div>
      <input type="hidden" name="content" value={stringifyData(parsed)} />
      <div className={styles.buttonGroup}>
        <button type="button" onClick={onReset} className={styles.secondaryButton}>
          Start Over
        </button>
        <SubmitButton>Generate Summary</SubmitButton>
      </div>
    </form>
  );
}

// Generating step component
function GeneratingStep({
  summary,
  imageAction,
  onBack,
}: Readonly<{
  summary: unknown;
  imageAction: (payload: FormData) => void | Promise<void>;
  onBack: () => void;
}>) {
  const summaryText = stringifyData(summary);
  return (
    <form action={imageAction} className={styles.reviewStage}>
      <h2>Step 3: Generate Image</h2>
      <div className={styles.summaryContent}>
        <h3>Generated Summary:</h3>
        <p className={styles.summaryText}>{summaryText}</p>
      </div>
      <input type="hidden" name="prompt" value={`Generate an image for: ${summaryText}`} />
      <div className={styles.buttonGroup}>
        <button type="button" onClick={onBack} className={styles.secondaryButton}>
          Back
        </button>
        <SubmitButton>Generate Image</SubmitButton>
      </div>
    </form>
  );
}

// Final review step: hands off to the real publish path instead of pretending to publish
function ApprovingStep({
  image,
  onContinue,
  onBack,
}: Readonly<{
  image: unknown;
  onContinue: () => void;
  onBack: () => void;
}>) {
  return (
    <div className={styles.reviewStage}>
      <h2>Step 4: Final Review</h2>
      <div className={styles.imagePreview}>
        <h3>Generated Image:</h3>
        {hasImageUrl(image) ? (
          <img src={image.imageUrl} alt="Generated content" className={styles.generatedImage} />
        ) : (
          <p className={styles.imagePlaceholder}>Image data: {JSON.stringify(image)}</p>
        )}
      </div>
      <p>
        Nothing has been published yet. Next you choose which connected platforms get this post and
        when. Publishing from there sends the summary text only; the image stays here.
      </p>
      <div className={styles.buttonGroup}>
        <button type="button" onClick={onBack} className={styles.secondaryButton}>
          Back
        </button>
        <button type="button" onClick={onContinue} className={styles.approveButton}>
          Approve and choose platforms
        </button>
      </div>
    </div>
  );
}

function hasData(result: { success: boolean; data?: unknown }): boolean {
  return result.success && result.data !== undefined && result.data !== null;
}

export function ReviewWorkflow() {
  const router = useRouter();
  const { user } = useAuth();
  const [state, dispatch] = useReducer(reviewReducer, initialReviewState);
  const [rawInput, setRawInput] = useState('');
  const stepRef = useStepFocus(state.step);

  // Each action only moves the workflow forward when it succeeds for the attempt it started
  // in, so a result that returns after Back or Start Over is dropped.
  const parseAction = async (formData: FormData) => {
    const attempt = state.attempt;
    const result = await parseContent(null, formData);
    dispatch(
      hasData(result)
        ? { type: 'parsed', attempt, data: result.data }
        : { type: 'failed', attempt, step: 'input', error: result.error || 'Parse failed' }
    );
  };

  const summaryAction = async (formData: FormData) => {
    const attempt = state.attempt;
    const result = await summarizeContent(null, formData);
    dispatch(
      hasData(result)
        ? { type: 'summarized', attempt, data: result.data }
        : {
            type: 'failed',
            attempt,
            step: 'summarizing',
            error: result.error || 'Summarization failed',
          }
    );
  };

  const imageAction = async (formData: FormData) => {
    const attempt = state.attempt;
    const result = await generateImage(null, formData);
    dispatch(
      hasData(result)
        ? { type: 'imageGenerated', attempt, data: result.data }
        : {
            type: 'failed',
            attempt,
            step: 'generating',
            error: result.error || 'Image generation failed',
          }
    );
  };

  const handleReset = () => {
    dispatch({ type: 'reset' });
    setRawInput('');
  };

  const handleContinue = () => {
    const handoff = user?.id ? buildReviewHandoff(state.summary, state.image, user.id) : null;
    if (!handoff || !saveReviewHandoff(handoff)) {
      dispatch({
        type: 'failed',
        attempt: state.attempt,
        step: 'approving',
        error:
          'The reviewed text could not be passed to the publish page. Copy the summary and paste it into Create Content.',
      });
      return;
    }
    router.push('/content/new?from=review');
  };

  const renderStepContent = () => {
    switch (state.step) {
      case 'input':
        return (
          <InputStep rawInput={rawInput} setRawInput={setRawInput} parseAction={parseAction} />
        );
      case 'summarizing':
        return (
          <SummarizingStep
            parsed={state.parsed}
            summaryAction={summaryAction}
            onReset={handleReset}
          />
        );
      case 'generating':
        return (
          <GeneratingStep
            summary={state.summary}
            imageAction={imageAction}
            onBack={() => dispatch({ type: 'back' })}
          />
        );
      case 'approving':
        return (
          <ApprovingStep
            image={state.image}
            onContinue={handleContinue}
            onBack={() => dispatch({ type: 'back' })}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className={styles.workflowContainer}>
      {state.error ? (
        <div className={styles.errorMessage} role="alert">
          <p>{state.error}</p>
          <div className={styles.buttonGroup}>
            <button
              type="button"
              onClick={() => dispatch({ type: 'dismissError' })}
              className={styles.secondaryButton}
            >
              Dismiss
            </button>
            <button type="button" onClick={handleReset} className={styles.resetButton}>
              Start Over
            </button>
          </div>
        </div>
      ) : null}

      <ProgressBar steps={reviewConfig.steps as ReviewConfigStep[]} currentStep={state.step} />

      <div ref={stepRef}>{renderStepContent()}</div>
    </div>
  );
}
