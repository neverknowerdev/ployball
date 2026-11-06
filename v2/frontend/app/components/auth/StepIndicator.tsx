import { cx } from "./ui";

/** "1 Account · 2 Team", shown while a new player signs up and sets up their team. */
export function StepIndicator({ step }: { step: 1 | 2 }) {
  const on = "font-bold text-green-700";
  return (
    <p className="text-xs text-gray-500" data-testid="signup-steps" aria-label={`Step ${step} of 2`}>
      <span className={cx(step === 1 && on)}>1 Account</span>
      <span aria-hidden="true"> · </span>
      <span className={cx(step === 2 && on)}>2 Team</span>
    </p>
  );
}
